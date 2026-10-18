"""`uvicorn app.wsgi:app` (the Dockerfile CMD)."""
from .main import create_app

app = create_app()
