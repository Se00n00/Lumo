"""HyDE theme catalog, gallery downloads, wallpapers and thumbnails."""

import mimetypes

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response

from ..services import hyde as service

router = APIRouter(tags=["hyde"])


@router.get("/hyde/themes")
def hyde_themes() -> dict:
    """Installed HyDE themes, active selection and extracted palettes."""
    return service.catalog()


@router.get("/hyde/available")
def hyde_available() -> dict:
    """Downloadable HyDE gallery themes with installed flags."""
    return service.available()


@router.post("/hyde/themes/download")
def hyde_download(payload: dict) -> dict:
    """Start one HyDE gallery theme download (multiple may run at once)."""
    return service.start_theme_download(str((payload or {}).get("name", "")))


@router.get("/hyde/themes/downloads")
def hyde_downloads() -> dict:
    """Progress snapshot for running and finished theme downloads."""
    return service.download_status()


@router.post("/hyde/themes/remove")
def hyde_remove(payload: dict) -> dict:
    """Remove one locally stored theme; system HyDE themes stay untouched."""
    return service.remove_theme(str((payload or {}).get("name", "")))


@router.get("/hyde/wallpaper")
def hyde_wallpaper(theme: str = "", name: str = "") -> Response:
    """Serve one wallpaper file from an installed HyDE theme."""
    path = service.wallpaper_path(theme, name)
    if path is None:
        raise HTTPException(status_code=404, detail="HyDE wallpaper not found")
    media_type = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
    return FileResponse(
        path,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.get("/hyde/thumbnail")
def hyde_thumbnail(theme: str = "", name: str = "", width: int = 320) -> Response:
    """Serve a cached JPEG thumbnail (falls back to the original image)."""
    thumb = service.thumbnail(theme, name, width)
    if thumb is not None:
        data, media_type = thumb
        return Response(
            content=data,
            media_type=media_type,
            headers={"Cache-Control": "private, max-age=3600"},
        )
    path = service.wallpaper_path(theme, name)
    if path is None:
        raise HTTPException(status_code=404, detail="HyDE wallpaper not found")
    media_type = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
    return FileResponse(path, media_type=media_type)
