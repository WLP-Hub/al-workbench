import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.database import get_db
from app.core.logging_system import record_audit_log
from app.core.security import (
    CurrentUser,
    create_access_token,
    get_client_ip,
    get_current_user,
    get_optional_user,
    hash_password,
    require_admin,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


class SetupRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=32)
    password: str = Field(..., min_length=6, max_length=128)
    display_name: str = "系统管理员"


class LoginRequest(BaseModel):
    username: str
    password: str


class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=32)
    password: str = Field(..., min_length=6, max_length=128)
    display_name: str = ""
    role: str = "user"


class ChangePasswordRequest(BaseModel):
    old_password: str
    new_password: str = Field(..., min_length=6, max_length=128)


def _set_auth_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key="al_token",
        value=token,
        httponly=True,
        samesite="lax",
        secure=settings.COOKIE_SECURE,
        max_age=settings.ACCESS_TOKEN_EXPIRE_HOURS * 3600,
        path="/",
    )


@router.get("/status")
async def auth_status(request: Request):
    user = await get_optional_user(request)
    async with get_db() as db:
        cursor = await db.execute("SELECT COUNT(*) FROM users")
        user_count = (await cursor.fetchone())[0]
    return {
        "auth_enabled": settings.AUTH_ENABLED,
        "needs_setup": settings.AUTH_ENABLED and user_count == 0,
        "authenticated": user is not None,
        "user": (
            {
                "id": user.id,
                "username": user.username,
                "display_name": user.display_name,
                "role": user.role,
            }
            if user
            else None
        ),
    }


@router.post("/setup")
async def setup_admin(payload: SetupRequest, request: Request, response: Response):
    async with get_db() as db:
        cursor = await db.execute("SELECT COUNT(*) FROM users")
        if (await cursor.fetchone())[0] > 0:
            raise HTTPException(status_code=400, detail="系统已初始化，请直接登录")

        user_id = str(uuid.uuid4())
        now = datetime.now(timezone.utc).isoformat()
        username = payload.username.strip()
        await db.execute(
            """
            INSERT INTO users (id, username, password_hash, display_name, role, is_active, last_login_at, created_at)
            VALUES (?, ?, ?, ?, 'admin', 1, ?, ?)
            """,
            (user_id, username, hash_password(payload.password), payload.display_name or username, now, now),
        )
        await db.commit()

    token = create_access_token(user_id, username, "admin")
    _set_auth_cookie(response, token)
    await record_audit_log(
        action="auth.setup",
        resource_type="user",
        resource_id=user_id,
        summary=f"首次初始化管理员账号: {username}",
        user_id=user_id,
        username=username,
        ip=get_client_ip(request),
    )
    return {
        "token": token,
        "user": {
            "id": user_id,
            "username": username,
            "display_name": payload.display_name or username,
            "role": "admin",
        },
    }


@router.post("/login")
async def login(payload: LoginRequest, request: Request, response: Response):
    username = payload.username.strip()
    ip = get_client_ip(request)
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT * FROM users WHERE username = ?", (username,)
        )
        row = await cursor.fetchone()
        if not row or not verify_password(payload.password, row["password_hash"]):
            await record_audit_log(
                action="auth.login_failed",
                resource_type="user",
                summary=f"登录失败（用户名或密码错误）: {username}",
                username=username,
                ip=ip,
                status="failed",
            )
            raise HTTPException(status_code=401, detail="用户名或密码错误")

        if not row["is_active"]:
            raise HTTPException(status_code=403, detail="账号已被禁用")

        now = datetime.now(timezone.utc).isoformat()
        await db.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (now, row["id"]))
        await db.commit()

    token = create_access_token(row["id"], row["username"], row["role"])
    _set_auth_cookie(response, token)
    await record_audit_log(
        action="auth.login",
        resource_type="user",
        resource_id=row["id"],
        summary=f"用户登录成功: {row['username']}",
        user_id=row["id"],
        username=row["username"],
        ip=ip,
    )
    return {
        "token": token,
        "user": {
            "id": row["id"],
            "username": row["username"],
            "display_name": row["display_name"] or row["username"],
            "role": row["role"],
        },
    }


@router.post("/logout")
async def logout(request: Request, response: Response):
    user = await get_optional_user(request)
    response.delete_cookie("al_token", path="/")
    if user:
        await record_audit_log(
            action="auth.logout",
            resource_type="user",
            resource_id=user.id,
            summary=f"用户登出: {user.username}",
            user_id=user.id,
            username=user.username,
            ip=get_client_ip(request),
        )
    return {"status": "logged_out"}


@router.get("/me")
async def me(user: CurrentUser = Depends(get_current_user)):
    return {
        "id": user.id,
        "username": user.username,
        "display_name": user.display_name,
        "role": user.role,
    }


@router.put("/password")
async def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    if not settings.AUTH_ENABLED:
        raise HTTPException(status_code=400, detail="当前为免登录本地模式")
    async with get_db() as db:
        cursor = await db.execute("SELECT password_hash FROM users WHERE id = ?", (user.id,))
        row = await cursor.fetchone()
        if not row or not verify_password(payload.old_password, row["password_hash"]):
            raise HTTPException(status_code=400, detail="原密码不正确")
        await db.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (hash_password(payload.new_password), user.id),
        )
        await db.commit()
    await record_audit_log(
        action="auth.password_change",
        resource_type="user",
        resource_id=user.id,
        summary=f"用户修改密码: {user.username}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"status": "updated"}


@router.get("/users")
async def list_users(_: CurrentUser = Depends(require_admin)):
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT id, username, display_name, role, is_active, last_login_at, created_at FROM users ORDER BY created_at ASC"
        )
        rows = await cursor.fetchall()
    return [dict(r) | {"is_active": bool(r["is_active"])} for r in rows]


@router.post("/users")
async def create_user(
    payload: RegisterRequest,
    request: Request,
    admin: CurrentUser = Depends(require_admin),
):
    username = payload.username.strip()
    role = "admin" if payload.role == "admin" else "user"
    now = datetime.now(timezone.utc).isoformat()
    uid = str(uuid.uuid4())
    async with get_db() as db:
        cursor = await db.execute("SELECT id FROM users WHERE username = ?", (username,))
        if await cursor.fetchone():
            raise HTTPException(status_code=400, detail="用户名已存在")
        await db.execute(
            """
            INSERT INTO users (id, username, password_hash, display_name, role, is_active, last_login_at, created_at)
            VALUES (?, ?, ?, ?, ?, 1, '', ?)
            """,
            (uid, username, hash_password(payload.password), payload.display_name or username, role, now),
        )
        await db.commit()

    await record_audit_log(
        action="user.create",
        resource_type="user",
        resource_id=uid,
        summary=f"管理员创建用户: {username} ({role})",
        user_id=admin.id,
        username=admin.username,
        ip=get_client_ip(request),
    )
    return {"id": uid, "username": username, "role": role}
