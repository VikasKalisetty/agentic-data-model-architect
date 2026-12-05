#!/usr/bin/env python3
from pathlib import Path
import sys

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPOSITORY_ROOT / "backend"))

from app.core.config import settings  # noqa: E402
from app.sample_erp.seed import seed_sample_database  # noqa: E402


if __name__ == "__main__":
    result = seed_sample_database(settings.duckdb_sample_path)
    print(
        f"Seeded {result['erp_table_count']} Erp tables and "
        f"{result['ice_table_count']} Ice tables at {result['database_path']}"
    )
    print(f"Metadata rows: {result['column_metadata_count']} columns")
    for table_name, row_count in result["row_counts"].items():
        print(f"Erp.{table_name}: {row_count}")
