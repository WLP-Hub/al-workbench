import asyncio
import os
import sys
import tempfile
from pathlib import Path

# 隔离测试数据库与日志目录，绝不污染本地生产数据
_TMP_DIR = tempfile.TemporaryDirectory(prefix="al_workbench_test_")
_TMP_PATH = Path(_TMP_DIR.name)
os.environ["AL_DATA_DIR"] = str(_TMP_PATH)
os.environ["AL_DB_PATH"] = str(_TMP_PATH / "test.db")
os.environ["AL_UPLOAD_DIR"] = str(_TMP_PATH / "uploads")
os.environ["AL_LOGS_DIR"] = str(_TMP_PATH / "logs")
os.environ["AL_AUTH_ENABLED"] = "true"
os.environ["AL_WORKSPACE_ALLOWED_ROOTS"] = str(Path(__file__).resolve().parent.parent.parent)

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from app.agent.tools import execute_agent_tool
from app.api.workflows import _topo_sort
from main import app


def run_smoke_tests():
    with TestClient(app) as client:
        # 1. Health check (public)
        h = client.get("/api/health").json()
        assert h["status"] == "ok" and h["auth_enabled"] is True

        # 2. Auth flow: unauthenticated request should be blocked
        assert client.get("/api/models").status_code == 401
        status_resp = client.get("/api/auth/status").json()
        assert status_resp["needs_setup"] is True

        # Setup initial admin
        setup = client.post(
            "/api/auth/setup",
            json={"username": "admin", "password": "password123", "display_name": "测试管理员"},
        )
        assert setup.status_code == 200
        token = setup.json()["token"]
        headers = {"Authorization": f"Bearer {token}"}

        # Duplicate setup rejected
        assert client.post("/api/auth/setup", json={"username": "admin2", "password": "password123"}).status_code == 400

        # Wrong password login rejected
        assert client.post("/api/auth/login", json={"username": "admin", "password": "wrong"}).status_code == 401

        # Models CRUD & mask
        assert client.get("/api/models", headers=headers).status_code == 200
        m = client.post(
            "/api/models",
            headers=headers,
            json={"name": "Test GPT", "provider": "openai", "model_id": "gpt-4o-mini", "api_key": "sk-1234567890abcdef"},
        ).json()
        models = client.get("/api/models", headers=headers).json()
        assert len(models) == 1 and models[0]["api_key_masked"] == "sk-1****cdef"
        assert client.delete(f"/api/models/{m['id']}", headers=headers).status_code == 200

        # Prompts & optimizer history
        prompts = client.get("/api/prompts", headers=headers).json()
        assert len(prompts) >= 3
        assert client.get("/api/prompts/optimizations", headers=headers).status_code == 200

        # RAG: create KB -> upload -> search -> delete document -> physical file cleaned
        kb = client.post("/api/kb", headers=headers, json={"name": "test_kb", "description": "smoke"}).json()
        kb_id = kb["id"]
        up = client.post(
            f"/api/kb/{kb_id}/upload",
            headers=headers,
            files={"file": ("note.md", "AL 工作台支持本地知识库 RAG 向量检索与 Dockerfile 部署".encode("utf-8"), "text/markdown")},
        )
        assert up.status_code == 200
        doc_id = up.json()["id"]
        hits = client.post(f"/api/kb/{kb_id}/search", headers=headers, json={"query": "Dockerfile 部署", "top_k": 2}).json()["hits"]
        assert len(hits) >= 1 and hits[0]["filename"] == "note.md"
        assert client.delete(f"/api/kb/{kb_id}/documents/{doc_id}", headers=headers).status_code == 200
        assert client.delete(f"/api/kb/{kb_id}", headers=headers).status_code == 200
        assert not (_TMP_PATH / "uploads" / kb_id).exists()

        # Chat conversation CRUD
        conv = client.post("/api/chat/conversations", headers=headers, json={"title": "smoke"}).json()
        assert client.delete(f"/api/chat/conversations/{conv['id']}", headers=headers).status_code == 200

        # Workflow CRUD + cycle detection
        wf = client.post(
            "/api/workflows", headers=headers, json={"name": "smoke_wf", "nodes": [], "edges": []}
        ).json()
        assert client.delete(f"/api/workflows/{wf['id']}", headers=headers).status_code == 200
        try:
            _topo_sort(
                [{"id": "a"}, {"id": "b"}],
                [{"source": "a", "target": "b"}, {"source": "b", "target": "a"}],
            )
            raise AssertionError("Cycle detection failed")
        except ValueError as exc:
            assert "循环依赖" in str(exc)

        # Artifacts
        art = client.post(
            "/api/artifacts",
            headers=headers,
            json={"title": "smoke_art", "artifact_type": "markdown", "language": "markdown", "content": "# Hello"},
        ).json()
        assert client.delete(f"/api/artifacts/{art['id']}", headers=headers).status_code == 200

        # Workspace tree + allowed path + traversal blocked
        tree_resp = client.get("/api/workspace/tree", headers=headers).json()
        assert "tree" in tree_resp and len(tree_resp["tree"]) > 0
        readme_path = str(Path(tree_resp["root"]) / "README.md")
        file_resp = client.get(f"/api/workspace/file?path={readme_path}", headers=headers)
        assert file_resp.status_code == 200 and "AL 工作台" in file_resp.json()["content"]
        # 路径越界必须被拒绝 (403)
        blocked_path = str(Path("C:/Windows/win.ini") if os.name == "nt" else Path("/etc/passwd"))
        assert client.get(f"/api/workspace/file?path={blocked_path}", headers=headers).status_code == 403

        # Agent tools
        root = Path(tree_resp["root"])
        out_list, _ = asyncio.run(execute_agent_tool(root, "list_files", {"path": ".", "max_depth": 1}))
        assert "README.md" in out_list
        out_search, _ = asyncio.run(execute_agent_tool(root, "search_code", {"query": "AL Workbench", "path": "backend"}))
        assert "config.py" in out_search
        _, plan_meta = asyncio.run(execute_agent_tool(root, "update_plan", {"steps": [{"title": "测试", "status": "done"}]}))
        assert len(plan_meta["plan_steps"]) == 1

        # Logs system: overview, access, audit, system, CSV export
        ov = client.get("/api/logs/overview", headers=headers).json()
        assert ov["access_total"] >= 1 and ov["audit_total"] >= 1
        assert client.get("/api/logs/access", headers=headers).json()["total"] >= 1
        assert client.get("/api/logs/audit", headers=headers).json()["total"] >= 1
        assert client.get("/api/logs/system", headers=headers).status_code == 200
        csv_resp = client.get("/api/logs/export/audit", headers=headers)
        assert csv_resp.status_code == 200 and "text/csv" in csv_resp.headers["content-type"]

        # Settings preferences, dashboard summary, backup export
        prefs = client.get("/api/settings/preferences", headers=headers).json()
        assert prefs["theme"] == "dark"
        updated_prefs = client.put(
            "/api/settings/preferences",
            headers=headers,
            json={"values": {"theme": "light", "accent": "violet", "rag_top_k": 6}},
        ).json()
        assert updated_prefs["theme"] == "light" and updated_prefs["rag_top_k"] == 6
        dash = client.get("/api/settings/dashboard", headers=headers).json()
        assert "counts" in dash and dash["counts"]["agents"] >= 6
        backup = client.get("/api/settings/export", headers=headers).json()
        assert "preferences" in backup and "agent_profiles" in backup

        # Notes & Todos CRUD
        note = client.post(
            "/api/notes",
            headers=headers,
            json={"kind": "todo", "title": "测试待办任务", "priority": "high"},
        ).json()
        assert client.put(f"/api/notes/{note['id']}", headers=headers, json={"is_done": True}).status_code == 200
        assert len(client.get("/api/notes?kind=todo", headers=headers).json()) == 1
        assert client.delete(f"/api/notes/{note['id']}", headers=headers).status_code == 200

        # Multi-agent team profiles CRUD
        agents = client.get("/api/team/agents", headers=headers).json()
        assert len(agents) >= 6 and any(a["is_supervisor"] for a in agents)
        custom = client.post(
            "/api/team/agents",
            headers=headers,
            json={
                "name": "SQL 专家",
                "role_title": "数据库调优",
                "system_prompt": "精通 SQLite 与索引优化。",
            },
        ).json()
        assert client.delete(f"/api/team/agents/{custom['id']}", headers=headers).status_code == 200
        assert client.get("/api/team/runs", headers=headers).status_code == 200

    try:
        _TMP_DIR.cleanup()
    except PermissionError:
        pass
    print("ALL_API_SMOKE_TESTS_PASSED")


if __name__ == "__main__":
    run_smoke_tests()
