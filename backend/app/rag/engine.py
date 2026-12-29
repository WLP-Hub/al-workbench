import hashlib
import re
from pathlib import Path
from typing import List, Tuple
import numpy as np
from pypdf import PdfReader
from docx import Document as DocxDocument


EMBEDDING_DIM = 384


def extract_text_from_file(file_path: Path) -> str:
    suffix = file_path.suffix.lower()
    if suffix in (".txt", ".md", ".csv", ".json", ".py", ".ts", ".tsx", ".js", ".html", ".yaml", ".yml", ".toml", ".sh"):
        return file_path.read_text(encoding="utf-8", errors="ignore")
    if suffix == ".pdf":
        reader = PdfReader(str(file_path))
        pages = [page.extract_text() or "" for page in reader.pages]
        return "\n\n".join(pages)
    if suffix == ".docx":
        doc = DocxDocument(str(file_path))
        return "\n".join(p.text for p in doc.paragraphs if p.text.strip())
    return file_path.read_text(encoding="utf-8", errors="ignore")


def split_text_chunks(text: str, chunk_size: int = 600, overlap: int = 100) -> List[str]:
    cleaned = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not cleaned:
        return []
    chunks: List[str] = []
    start = 0
    length = len(cleaned)
    while start < length:
        end = min(start + chunk_size, length)
        chunk = cleaned[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= length:
            break
        start = max(end - overlap, start + 1)
    return chunks


def compute_local_embedding(text: str, dim: int = EMBEDDING_DIM) -> List[float]:
    """
    Lightweight offline-capable character/word n-gram hashing embedding.
    Works for both Chinese (character unigrams/bigrams) and English (word tokens).
    """
    vec = np.zeros(dim, dtype=np.float32)
    normalized = text.lower().strip()
    if not normalized:
        return vec.tolist()

    tokens: List[str] = re.findall(r"[a-z0-9_]+", normalized)
    cjk_chars = re.findall(r"[\u4e00-\u9fff]", normalized)
    tokens.extend(cjk_chars)
    for i in range(len(cjk_chars) - 1):
        tokens.append(cjk_chars[i] + cjk_chars[i + 1])

    if not tokens:
        tokens = list(normalized)

    for tok in tokens:
        digest = hashlib.blake2b(tok.encode("utf-8"), digest_size=8).digest()
        idx = int.from_bytes(digest[:4], "little") % dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        vec[idx] += sign

    norm = float(np.linalg.norm(vec))
    if norm > 0:
        vec = vec / norm
    return vec.tolist()


def rank_chunks(
    query: str,
    candidates: List[Tuple[str, str, str, str, List[float]]],
    top_k: int = 4,
) -> List[dict]:
    """
    Vectorized batch cosine similarity ranking using NumPy matrix multiplication.
    candidates: list of (chunk_id, doc_id, filename, content, embedding_list)
    """
    if not candidates:
        return []

    q_vec = np.array(compute_local_embedding(query), dtype=np.float32)
    q_norm = float(np.linalg.norm(q_vec))
    if q_norm == 0.0:
        return []

    matrix = np.array([item[4] for item in candidates], dtype=np.float32)
    norms = np.linalg.norm(matrix, axis=1) * q_norm
    scores = np.divide(
        matrix @ q_vec,
        norms,
        out=np.zeros(len(candidates), dtype=np.float32),
        where=norms > 0,
    )

    top_indices = np.argsort(scores)[::-1][:top_k]
    return [
        {
            "chunk_id": candidates[i][0],
            "doc_id": candidates[i][1],
            "filename": candidates[i][2],
            "content": candidates[i][3],
            "score": round(float(scores[i]), 4),
        }
        for i in top_indices
    ]
