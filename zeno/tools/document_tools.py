"""
Document generation tools for Word, PDF, PowerPoint, Markdown, and text files.
Category: file_write
"""

from __future__ import annotations

import re
from typing import Any
from xml.sax.saxutils import escape

import docx
from pptx import Presentation
from pptx.util import Inches, Pt
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import Flowable, Paragraph, SimpleDocTemplate, Spacer

from zeno.tools.file_tools import validate_and_resolve_path


def sanitize_filename(name: str) -> str:
    """Strip unsafe filesystem characters from title for clean filename."""
    cleaned = re.sub(r'[\\/*?:"<>|]', "", name).strip()
    cleaned = re.sub(r"\s+", "_", cleaned)
    if not cleaned:
        cleaned = "untitled_document"
    return cleaned[:100]


def create_document(
    title: str,
    content: str,
    file_type: str = "docx",
    folder: str = "Documents",
    output_path: str = "",
) -> str:
    """
    Create a formatted document (.docx, .pdf, .md, or .txt) in an allowed folder.

    Args:
        title: Document heading and base filename.
        content: Document body text. Paragraphs are split on newlines.
        file_type: Document format, one of 'docx', 'pdf', 'md', or 'txt'. Defaults to 'docx'.
        folder: Subdirectory inside allowed folders (e.g. 'Documents').
        output_path: Exact in-workspace file path; overrides folder and title-derived filename.

    Returns:
        str: Absolute filesystem path to the created document.
    """
    fmt = file_type.lower().strip().lstrip(".")
    if fmt not in ["docx", "pdf", "md", "txt"]:
        raise ValueError("file_type must be one of: 'docx', 'pdf', 'md', or 'txt'.")

    if output_path:
        file_path = validate_and_resolve_path(output_path, is_write=True)
        if file_path.suffix.lower() != f".{fmt}":
            raise ValueError(f"output_path must end in '.{fmt}'.")
        target_dir = file_path.parent
    else:
        target_dir = validate_and_resolve_path(folder, is_write=True)
        file_path = (target_dir / f"{sanitize_filename(title)}.{fmt}").resolve()
    target_dir.mkdir(parents=True, exist_ok=True)

    if fmt == "docx":
        doc = docx.Document()
        doc.add_heading(title, level=0)
        paragraphs = content.split("\n")
        for para in paragraphs:
            para_str = para.strip()
            if para_str:
                doc.add_paragraph(para_str)
        doc.save(str(file_path))

    elif fmt == "pdf":
        styles = getSampleStyleSheet()
        styles.add(ParagraphStyle(
            name="ZenoTitle",
            parent=styles["Title"],
            alignment=TA_CENTER,
            textColor=colors.HexColor("#183153"),
            spaceAfter=18,
        ))
        story: list[Flowable] = [Paragraph(escape(title), styles["ZenoTitle"])]
        for line in content.splitlines():
            text = line.strip()
            if not text:
                story.append(Spacer(1, 6))
            elif text.startswith("### "):
                story.append(Paragraph(escape(text[4:]), styles["Heading3"]))
            elif text.startswith("## "):
                story.append(Paragraph(escape(text[3:]), styles["Heading2"]))
            elif text.startswith("# "):
                story.append(Paragraph(escape(text[2:]), styles["Heading1"]))
            elif text.startswith(("- ", "* ")):
                story.append(Paragraph(f"- {escape(text[2:])}", styles["BodyText"]))
            else:
                story.append(Paragraph(escape(text), styles["BodyText"]))

        def draw_page_number(canvas: Any, _: Any) -> None:
            canvas.saveState()
            canvas.setFont("Helvetica", 8)
            canvas.setFillColor(colors.grey)
            canvas.drawRightString(letter[0] - inch, 0.45 * inch, str(canvas.getPageNumber()))
            canvas.restoreState()

        SimpleDocTemplate(
            str(file_path),
            pagesize=letter,
            rightMargin=0.75 * inch,
            leftMargin=0.75 * inch,
            topMargin=0.75 * inch,
            bottomMargin=0.75 * inch,
            title=title,
        ).build(story, onFirstPage=draw_page_number, onLaterPages=draw_page_number)

    elif fmt == "md":
        with open(file_path, "w", encoding="utf-8") as f:
            f.write(f"# {title}\n\n{content}\n")

    else:  # txt
        with open(file_path, "w", encoding="utf-8") as f:
            f.write(f"{title}\n{'=' * len(title)}\n\n{content}\n")

    return str(file_path)


def create_presentation(
    title: str,
    slides: list[dict[str, str]],
    folder: str = "output",
    output_path: str = "",
) -> str:
    """
    Create a PowerPoint presentation from slide titles and newline-separated bullets.

    Each slide must contain a 'title' and may contain 'bullets' or 'content'.
    Include a final sources slide with the researched URLs when the presentation
    uses web research.
    """
    if not isinstance(slides, list) or not slides or len(slides) > 40:
        raise ValueError("slides must contain between 1 and 40 slide objects.")

    if output_path:
        file_path = validate_and_resolve_path(output_path, is_write=True)
        if file_path.suffix.lower() != ".pptx":
            raise ValueError("output_path must end in '.pptx'.")
        target_dir = file_path.parent
    else:
        target_dir = validate_and_resolve_path(folder, is_write=True)
        file_path = target_dir / f"{sanitize_filename(title)}.pptx"
    target_dir.mkdir(parents=True, exist_ok=True)

    presentation = Presentation()
    presentation.core_properties.title = title
    presentation.core_properties.subject = "Presentation generated by Zeno"
    title_slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    title_box = title_slide.shapes.add_textbox(Inches(0.8), Inches(2.2), Inches(8.5), Inches(1.2))
    title_box.text_frame.text = title[:200]
    title_box.text_frame.paragraphs[0].font.size = Pt(34)
    subtitle_box = title_slide.shapes.add_textbox(Inches(0.8), Inches(3.6), Inches(8.5), Inches(0.7))
    subtitle_box.text_frame.text = "Prepared by Zeno"
    subtitle_box.text_frame.paragraphs[0].font.size = Pt(18)

    for index, slide_data in enumerate(slides, start=1):
        if not isinstance(slide_data, dict):
            raise ValueError(f"Slide {index} must be an object with a title and bullet text.")
        slide_title = str(slide_data.get("title", "")).strip()
        if not slide_title:
            raise ValueError(f"Slide {index} is missing a title.")
        bullet_text = str(slide_data.get("bullets", slide_data.get("content", "")))

        slide = presentation.slides.add_slide(presentation.slide_layouts[6])
        heading = slide.shapes.add_textbox(Inches(0.7), Inches(0.4), Inches(8.7), Inches(0.8))
        heading.text_frame.text = slide_title[:200]
        heading.text_frame.paragraphs[0].font.size = Pt(28)
        body_shape = slide.shapes.add_textbox(Inches(0.8), Inches(1.5), Inches(8.5), Inches(5.3))
        body = body_shape.text_frame
        body.clear()
        bullet_lines = [line.strip().lstrip("-* ").strip() for line in bullet_text.splitlines() if line.strip()]
        if not bullet_lines:
            bullet_lines = [bullet_text.strip() or slide_title]
        for bullet_index, line in enumerate(bullet_lines[:8]):
            paragraph = body.paragraphs[0] if bullet_index == 0 else body.add_paragraph()
            paragraph.text = f"- {line[:260]}"
            paragraph.level = 0
            paragraph.font.size = Pt(18)
        if len(bullet_lines) > 8:
            paragraph = body.add_paragraph()
            paragraph.text = f"... {len(bullet_lines) - 8} more points omitted"
            paragraph.font.size = Pt(14)

    presentation.save(str(file_path))
    return str(file_path.resolve())
