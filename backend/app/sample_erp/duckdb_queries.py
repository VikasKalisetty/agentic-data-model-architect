from __future__ import annotations

from collections.abc import Iterator
from threading import Timer
from typing import Any, NoReturn

import duckdb

from app.core.config import settings


class DuckDBQueryTimeoutError(RuntimeError):
    pass


class TimedQueryResult:
    def __init__(
        self,
        result: duckdb.DuckDBPyConnection,
        timer: Timer,
        timeout_seconds: int,
    ) -> None:
        self._result = result
        self._timer = timer
        self._timeout_seconds = timeout_seconds

    def _finish_timer(self) -> None:
        self._timer.cancel()
        if self._timer.is_alive():
            self._timer.join()

    def _raise_timeout(self, error: duckdb.InterruptException) -> NoReturn:
        raise DuckDBQueryTimeoutError(
            f"DuckDB query exceeded the {self._timeout_seconds}-second timeout."
        ) from error

    def fetchone(self) -> tuple[Any, ...] | None:
        try:
            return self._result.fetchone()
        except duckdb.InterruptException as error:
            self._raise_timeout(error)
        finally:
            self._finish_timer()

    def fetchall(self) -> list[tuple[Any, ...]]:
        try:
            return self._result.fetchall()
        except duckdb.InterruptException as error:
            self._raise_timeout(error)
        finally:
            self._finish_timer()

    def __iter__(self) -> Iterator[tuple[Any, ...]]:
        try:
            yield from self._result
        except duckdb.InterruptException as error:
            self._raise_timeout(error)
        finally:
            self._finish_timer()

    def __getattr__(self, name: str) -> Any:
        return getattr(self._result, name)


class TimedDuckDBConnection:
    def __init__(self, connection: duckdb.DuckDBPyConnection) -> None:
        self._connection = connection

    def execute(self, query: str, *args: Any, **kwargs: Any) -> TimedQueryResult:
        timeout_seconds = settings.duckdb_query_timeout_seconds
        timer = Timer(timeout_seconds, self._connection.interrupt)
        timer.daemon = True
        timer.start()
        try:
            result = self._connection.execute(query, *args, **kwargs)
        except duckdb.InterruptException as error:
            timer.cancel()
            if timer.is_alive():
                timer.join()
            raise DuckDBQueryTimeoutError(
                f"DuckDB query exceeded the {timeout_seconds}-second timeout."
            ) from error
        except BaseException:
            timer.cancel()
            if timer.is_alive():
                timer.join()
            raise
        return TimedQueryResult(
            result,
            timer,
            timeout_seconds,
        )

    def close(self) -> None:
        self._connection.close()


def connect_read_only(database_path: str) -> TimedDuckDBConnection:
    return TimedDuckDBConnection(duckdb.connect(database_path, read_only=True))
