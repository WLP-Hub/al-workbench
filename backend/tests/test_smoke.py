import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from app.agent.tools import execute_agent_tool
from main import app


def run_smoke_tests():
    with TestClient(app) as client:
        assert client.get("/api/health").json()["status"] == "ok"
        assert client.get("/api/models").status_code == 200

        prompts = client.get("/api/prompts").json()
        assert len(prompts) >= 3

        kb = client.post("/api/kb", json={"name": "test_kb", "description": "smoke"}).json()
        kb_id = kb["id"]
        assert client.delete(f"/api/kb/{kb_id}").status_code == 200

        conv = client.post("/api/chat/conversations", json={"title": "smoke"}).json()
        conv_id = conv["id"]
        assert client.delete(f"/api/chat/conversations/{conv_id}").status_code == 200

        wf = client.post(
            "/api/workflows", json={"name": "smoke_wf", "nodes": [], "edges": []}
        ).json()
        wf_id = wf["id"]
        assert client.delete(f"/api/workflows/{wf_id}").status_code == 200

        art = client.post(
            "/api/artifacts",
            json={
                "title": "smoke_art",
                "artifact_type": "markdown",
                "language": "markdown",
                "content": "# Hello",
            },
        ).json()
        art_id = art["id"]
        assert client.delete(f"/api/artifacts/{art_id}").status_code == 200

        tree_resp = client.get("/api/workspace/tree").json()
        assert "tree" in tree_resp and len(tree_resp["tree"]) > 0
        readme_path = str(Path(tree_resp["root"]) / "README.md")
        file_resp = client.get(f"/api/workspace/file?path={readme_path}")
        assert file_resp.status_code == 200
        assert "AL 工作台" in file_resp.json()["content"]

        root = Path(tree_resp["root"])
        out_list, _ = asyncio.run(execute_agent_tool(root, "list_files", {"path": ".", "max_depth": 1}))
        assert "README.md" in out_list
        out_search, _ = asyncio.run(execute_agent_tool(root, "search_code", {"query": "AL Workbench", "path": "backend"}))
        assert "config.py" in out_search
        _, plan_meta = asyncio.run(
            execute_agent_tool(root, "update_plan", {"steps": [{"title": "测试", "status": "done"}]})
        )
        assert len(plan_meta["plan_steps"]) == 1

    print("ALL_API_SMOKE_TESTS_PASSED")


if __name__ == "__main__":
    run_smoke_tests()
