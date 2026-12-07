from __future__ import annotations

import json
import logging
import math
import os
import re
import struct
from pathlib import Path
from typing import Any

from zeno.safety.path_validator import validate_approved_path
from zeno.ultra.flags import enabled
from zeno.ultra.pipeline import cached_query_embedding
from .store import ProjectStore

logger = logging.getLogger("zeno.projects.retrieval")


class ProjectRetrieval:
    def __init__(self, store: ProjectStore) -> None:
        self.store = store

    def _project_root(self, project_id: str) -> Path:
        return self.store.project_dir(project_id).resolve()

    def _contained(self, project_id: str, path: str) -> Path:
        root = self._project_root(project_id)
        candidate = Path(path).expanduser()
        if not candidate.is_absolute():
            candidate = root / candidate
        resolved = candidate.resolve()
        inside_project = resolved == root or root in resolved.parents
        explicitly_linked = False
        if not inside_project:
            for item in self.store.list_knowledge(project_id):
                source_value = str(item.get("source_path") or "")
                stored_value = str(item.get("stored_path") or "")
                if not source_value:
                    continue
                source = Path(source_value).expanduser().resolve()
                if item.get("kind") == "folder_link":
                    explicitly_linked = resolved == source or source in resolved.parents
                else:
                    stored = Path(stored_value).expanduser().resolve() if stored_value else source
                    explicitly_linked = resolved in {source, stored}
                if explicitly_linked:
                    break
        if not inside_project and not explicitly_linked:
            raise ValueError("Path escapes project containment")
        valid, _, _ = validate_approved_path(resolved)
        if not valid:
            raise ValueError("Path blocked by safety rules")
        return resolved

    def search(self, project_id: str, query: str, k: int = 6) -> list[dict[str, Any]]:
        terms = list(dict.fromkeys(re.findall(r"[A-Za-z0-9_]+", query.lower())))
        if not terms:
            return []
        ranked: list[dict[str, Any]] = []
        with self.store._connect() as conn:
            try:
                base_query = (
                    "SELECT chunk_id,path,start_line,end_line,text,bm25(chunks_fts) rank "
                    "FROM chunks_fts JOIN chunks ON chunks.id=chunks_fts.chunk_id "
                    "JOIN knowledge_items ON knowledge_items.id=chunks.item_id "
                    "WHERE knowledge_items.project_id=? AND chunks_fts MATCH ? "
                    "ORDER BY rank LIMIT ?"
                )
                rows = conn.execute(
                    base_query, (project_id, " AND ".join(f'"{term}"' for term in terms), max(1, k))
                ).fetchall()
                if not rows and len(terms) > 1:
                    rows = conn.execute(
                        base_query, (project_id, " OR ".join(f'"{term}"' for term in terms), max(1, k))
                    ).fetchall()
                for row in rows:
                    ranked.append({"chunk_id": row[0], "path": row[1], "start_line": row[2],
                                   "end_line": row[3], "text": row[4], "score": float(row[5])})
            except Exception:
                rows = conn.execute(
                    "SELECT id,path,start_line,end_line,text FROM chunks "
                    "WHERE item_id IN (SELECT id FROM knowledge_items WHERE project_id=?)",
                    (project_id,),
                ).fetchall()
                query_terms = [term for term in terms if len(term) > 1]
                for row in rows:
                    score = sum(term in str(row[4]).lower() for term in query_terms)
                    if score:
                        ranked.append({"chunk_id": row[0], "path": row[1], "start_line": row[2],
                                       "end_line": row[3], "text": row[4], "score": -float(score)})
                ranked.sort(key=lambda hit: hit["score"])
        if enabled("query_embedding_cache"):
            try:
                semantic = self._semantic_search(project_id, query, k)
                if semantic:
                    return self._hybrid_rank(ranked, semantic, k)
            except Exception:
                logger.exception("Ultra semantic project retrieval failed; keeping FTS results.")
        # Ensure returned paths belong to project or a source-linked document.
        return ranked[:k]

    def _semantic_search(self, project_id: str, query: str, k: int) -> list[dict[str, Any]]:
        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if not api_key or api_key == "your_key_here":
            return []
        with self.store._connect() as conn:
            model_row = conn.execute(
                "SELECT e.model FROM embeddings e "
                "JOIN chunks c ON c.id=e.chunk_id "
                "JOIN knowledge_items i ON i.id=c.item_id "
                "WHERE i.project_id=? AND e.vector IS NOT NULL AND e.model IS NOT NULL "
                "LIMIT 1",
                (project_id,),
            ).fetchone()
            if not model_row:
                return []
            model = str(model_row[0])
            if not model.startswith("gemini-"):
                return []

        from google import genai
        from google.genai import types
        from zeno.ultra.flags import enabled as ultra_enabled
        def create_client():
            return genai.Client(api_key=api_key)
        if ultra_enabled("provider_reuse"):
            from zeno.ultra.provider_clients import cached_provider_client
            client = cached_provider_client("gemini-embedding", api_key, create_client)
        else:
            client = create_client()

        def compute_query_vector():
            response = client.models.embed_content(
                model=model,
                contents=query,
                config=types.EmbedContentConfig(task_type="RETRIEVAL_QUERY"),
            )
            embeddings = getattr(response, "embeddings", None) or []
            if not embeddings:
                raise RuntimeError("Gemini returned no query embedding.")
            values = getattr(embeddings[0], "values", None)
            if not values:
                raise RuntimeError("Gemini returned an empty query embedding.")
            return values

        query_vector = cached_query_embedding(model, query, compute_query_vector)
        with self.store._connect() as conn:
            rows = conn.execute(
                "SELECT c.id,c.path,c.start_line,c.end_line,c.text,e.vector "
                "FROM embeddings e JOIN chunks c ON c.id=e.chunk_id "
                "JOIN knowledge_items i ON i.id=c.item_id "
                "WHERE i.project_id=? AND e.model=? AND e.vector IS NOT NULL",
                (project_id, model),
            ).fetchall()
        scored: list[dict[str, Any]] = []
        query_norm = math.sqrt(sum(value * value for value in query_vector))
        if query_norm == 0:
            return []
        for row in rows:
            vector = self._decode_embedding(row[5])
            if len(vector) != len(query_vector):
                continue
            norm = math.sqrt(sum(value * value for value in vector))
            if norm == 0:
                continue
            score = sum(left * right for left, right in zip(query_vector, vector)) / (query_norm * norm)
            scored.append({
                "chunk_id": row[0],
                "path": row[1],
                "start_line": row[2],
                "end_line": row[3],
                "text": row[4],
                "score": score,
            })
        scored.sort(key=lambda hit: hit["score"], reverse=True)
        return scored[:max(k, 1)]

    @staticmethod
    def _decode_embedding(value: Any) -> tuple[float, ...]:
        if isinstance(value, memoryview):
            value = value.tobytes()
        if isinstance(value, (bytes, bytearray)):
            try:
                decoded = json.loads(bytes(value).decode("utf-8"))
                if isinstance(decoded, list):
                    return tuple(float(item) for item in decoded)
            except (UnicodeDecodeError, json.JSONDecodeError, TypeError, ValueError):
                pass
            raw = bytes(value)
            if len(raw) % 4:
                raise ValueError("Stored embedding has an unsupported byte length.")
            return tuple(struct.unpack(f"<{len(raw) // 4}f", raw))
        if isinstance(value, str):
            decoded = json.loads(value)
            if isinstance(decoded, list):
                return tuple(float(item) for item in decoded)
        if isinstance(value, (list, tuple)):
            return tuple(float(item) for item in value)
        raise ValueError("Stored embedding has an unsupported format.")

    @staticmethod
    def _hybrid_rank(
        lexical: list[dict[str, Any]],
        semantic: list[dict[str, Any]],
        k: int,
    ) -> list[dict[str, Any]]:
        ranked: dict[str, dict[str, Any]] = {}
        scores: dict[str, float] = {}
        for hits in (lexical, semantic):
            for rank, hit in enumerate(hits, 1):
                chunk_id = str(hit.get("chunk_id") or "")
                if not chunk_id:
                    continue
                ranked.setdefault(chunk_id, hit)
                scores[chunk_id] = scores.get(chunk_id, 0.0) + 1.0 / (60 + rank)
        return sorted(
            (dict(hit, score=scores[chunk_id]) for chunk_id, hit in ranked.items()),
            key=lambda hit: hit["score"],
            reverse=True,
        )[:max(k, 1)]

    def read(self, project_id: str, path: str, line_range: list[int] | tuple[int, int] | None = None) -> dict[str, Any]:
        resolved = self._contained(project_id, path)
        if not resolved.exists():
            return {"ok": False, "error": "File not found"}
        text = resolved.read_text(encoding="utf-8", errors="replace")
        if line_range:
            start = max(1, int(line_range[0]))
            end = max(start, int(line_range[1]) if len(line_range) > 1 else start)
            lines = text.splitlines()
            text = "\n".join(lines[start - 1:end])
        return {"ok": True, "path": str(resolved), "text": text}

    def list(self, project_id: str, dir: str = ".") -> list[dict[str, Any]]:
        resolved = self._contained(project_id, dir)
        if not resolved.exists() or not resolved.is_dir():
            return []
        return [{"name": p.name, "path": str(p), "is_directory": p.is_dir(),
                 "size": p.stat().st_size if p.is_file() else 0}
                for p in sorted(resolved.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower()))]

    def grep(self, project_id: str, regex: str) -> list[dict[str, Any]]:
        roots = [self._project_root(project_id)]
        for item in self.store.list_knowledge(project_id):
            if item.get("kind") == "folder_link" and item.get("source_path"):
                linked = Path(str(item["source_path"])).expanduser().resolve()
                if linked.is_dir() and linked not in roots:
                    roots.append(linked)
        pattern = re.compile(regex)
        matches: list[dict[str, Any]] = []
        for root in roots:
            for path in root.rglob("*"):
                if not path.is_file() or path.is_symlink():
                    continue
                try:
                    text = path.read_text(encoding="utf-8", errors="replace")
                except Exception:
                    continue
                for idx, line in enumerate(text.splitlines(), 1):
                    if pattern.search(line):
                        matches.append({"path": str(path), "line": idx, "text": line})
                        if len(matches) >= 500:
                            return matches
        return matches
