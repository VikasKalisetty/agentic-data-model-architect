import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from app.api.routes import router
from app.core.config import settings
from app.db.session import initialize_database
from app.workflows.demo import create_demo_graph


@asynccontextmanager
async def lifespan(application: FastAPI):
    initialize_database()
    async with AsyncSqliteSaver.from_conn_string(
        str(settings.sqlite_app_state_path)
    ) as checkpointer:
        await checkpointer.setup()
        application.state.workflow_graph = create_demo_graph(checkpointer)
        application.state.run_tasks = set()
        try:
            yield
        finally:
            if application.state.run_tasks:
                await asyncio.gather(
                    *application.state.run_tasks,
                    return_exceptions=True,
                )


app = FastAPI(title=settings.app_name, version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)
