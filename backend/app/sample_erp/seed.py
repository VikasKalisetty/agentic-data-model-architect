from __future__ import annotations

import os
import random
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

import duckdb

from app.sample_erp.catalog import (
    ALL_ERP_TABLES,
    COMPANIES,
    ICE_TABLES,
    TABLE_BY_NAME,
    TABLES,
    quote_identifier,
)
from app.sample_erp.duckdb_queries import connect_read_only

SEED = 20261205
NAMESPACE = uuid.UUID("9ecb9e8d-4c15-46c2-97af-481a81e13ad2")
VENDOR_COUNT_PER_COMPANY = 50
PART_COUNT_PER_COMPANY = 60
PLANT_COUNT_PER_COMPANY = 4
WAREHOUSE_COUNT_PER_COMPANY = 6
BIN_CODES = ("A-01", "A-02", "B-01", "B-02", "C-01", "C-02")
PO_COUNT_PER_COMPANY = 1000
PO_LINES_PER_ORDER = 4
PART_TRAN_COUNT_PER_COMPANY = 17500
BUYER_COUNT_PER_COMPANY = 12
DMR_COUNT_PER_COMPANY = 30
SECONDARY_DOC_COUNT_PER_COMPANY = 60


@dataclass(frozen=True)
class ColumnDefinition:
    name: str
    data_type: str
    description: str
    nullable: bool = False


KEY_TYPES = {
    "PONum": "BIGINT",
    "POLine": "BIGINT",
    "PORelNum": "BIGINT",
    "VendorNum": "BIGINT",
    "BuyerID": "VARCHAR",
    "PackSlip": "VARCHAR",
    "PackLine": "BIGINT",
    "InvoiceNum": "VARCHAR",
    "InvoiceLine": "BIGINT",
    "PartNum": "VARCHAR",
    "Plant": "VARCHAR",
    "WarehouseCode": "VARCHAR",
    "BinNum": "VARCHAR",
    "LotNum": "VARCHAR",
    "TranNum": "BIGINT",
    "ReqNum": "BIGINT",
    "ReqLine": "BIGINT",
    "TermsCode": "VARCHAR",
    "CheckNum": "VARCHAR",
    "RevisionNum": "VARCHAR",
    "MtlSeq": "BIGINT",
    "UOMCode": "VARCHAR",
    "ClassID": "VARCHAR",
    "ProdCode": "VARCHAR",
    "CostID": "VARCHAR",
    "DemandType": "VARCHAR",
    "DemandNum": "VARCHAR",
    "DemandLine": "BIGINT",
    "SerialNumber": "VARCHAR",
    "AllocID": "BIGINT",
    "ZoneID": "VARCHAR",
    "DMRNum": "BIGINT",
    "ActionNum": "BIGINT",
    "NonConfNum": "BIGINT",
    "ExpNum": "BIGINT",
    "TaxCode": "VARCHAR",
    "CurrencyCode": "VARCHAR",
    "CountryCode": "VARCHAR",
    "ShipViaCode": "VARCHAR",
    "GroupCode": "VARCHAR",
    "PurPoint": "VARCHAR",
    "Company": "VARCHAR",
    "SysRowID": "VARCHAR",
    "SysRevID": "BIGINT",
}

BASE_DESCRIPTIONS = {
    "Company": "Company identifier partitioning multi-company ERP records.",
    "SysRowID": "System-generated unique row identifier; technical, not a business key.",
    "SysRevID": "System row revision counter.",
}

EXTRA_COLUMNS: dict[str, tuple[ColumnDefinition, ...]] = {
    "POHeader": (
        ColumnDefinition("VendorNum", "BIGINT", "Supplier on the purchase order."),
        ColumnDefinition("BuyerID", "VARCHAR", "Buyer responsible for the order."),
        ColumnDefinition("OrderDate", "DATE", "Date the purchase order was created."),
        ColumnDefinition("TermsCode", "VARCHAR", "Supplier payment terms."),
        ColumnDefinition("ShipViaCode", "VARCHAR", "Shipping method code."),
        ColumnDefinition(
            "OrderTotal", "DECIMAL(18,4)", "Extended purchase order value."
        ),
        ColumnDefinition("IsOpen", "BOOLEAN", "Whether the purchase order is open."),
    ),
    "PODetail": (
        ColumnDefinition("LineDesc", "VARCHAR", "Description of the ordered line."),
        ColumnDefinition(
            "OrderQty",
            "DECIMAL(18,4)",
            "Quantity ordered at purchase-order-line grain.",
        ),
        ColumnDefinition(
            "UnitCost", "DECIMAL(18,4)", "Unit cost for the purchase order line."
        ),
        ColumnDefinition(
            "LineType", "VARCHAR", "Inventory or service line classification."
        ),
    ),
    "PORel": (
        ColumnDefinition(
            "DueDate", "DATE", "Requested delivery date for this release."
        ),
        ColumnDefinition(
            "RelQty", "DECIMAL(18,4)", "Quantity assigned to this PO release."
        ),
        ColumnDefinition("Plant", "VARCHAR", "Receiving plant for the release."),
        ColumnDefinition("IsOpen", "BOOLEAN", "Whether this release remains open."),
    ),
    "Vendor": (
        ColumnDefinition("Name", "VARCHAR", "Supplier display name."),
        ColumnDefinition("CountryCode", "VARCHAR", "Supplier country."),
        ColumnDefinition("IsActive", "BOOLEAN", "Whether the supplier is active."),
    ),
    "RcvHead": (
        ColumnDefinition(
            "VendorNum", "BIGINT", "Supplier associated with the receipt."
        ),
        ColumnDefinition("ReceiptDate", "DATE", "Date goods were received."),
    ),
    "RcvDtl": (
        ColumnDefinition("PONum", "BIGINT", "Referenced purchase order."),
        ColumnDefinition("POLine", "BIGINT", "Referenced purchase order line."),
        ColumnDefinition(
            "PORelNum",
            "BIGINT",
            "Referenced PO release; may be blank in source data.",
            True,
        ),
        ColumnDefinition(
            "VendorNum", "BIGINT", "Supplier reported on the receipt line."
        ),
        ColumnDefinition("PartNum", "VARCHAR", "Received part identifier."),
        ColumnDefinition(
            "ReceivedQty", "DECIMAL(18,4)", "Quantity received on this receipt line."
        ),
        ColumnDefinition("ReceiptDate", "DATE", "Date goods were received."),
    ),
    "APInvHed": (
        ColumnDefinition("VendorNum", "BIGINT", "Supplier that issued the invoice."),
        ColumnDefinition("InvoiceDate", "DATE", "Supplier invoice date."),
        ColumnDefinition("InvoiceTotal", "DECIMAL(18,4)", "Total invoice value."),
        ColumnDefinition("IsPosted", "BOOLEAN", "Whether the invoice has been posted."),
    ),
    "APInvDtl": (
        ColumnDefinition(
            "PONum",
            "BIGINT",
            "Referenced purchase order; can be orphaned in source data.",
            True,
        ),
        ColumnDefinition(
            "POLine",
            "BIGINT",
            "Referenced PO line; can be orphaned in source data.",
            True,
        ),
        ColumnDefinition(
            "PORelNum",
            "BIGINT",
            "Referenced PO release; optional invoice allocation.",
            True,
        ),
        ColumnDefinition("PartNum", "VARCHAR", "Invoiced part identifier."),
        ColumnDefinition("ExtCost", "DECIMAL(18,4)", "Extended invoice line amount."),
        ColumnDefinition(
            "VendorNum", "BIGINT", "Supplier reported on the invoice line."
        ),
    ),
    "Part": (
        ColumnDefinition("PartDescription", "VARCHAR", "Part master description."),
        ColumnDefinition("ClassID", "VARCHAR", "Inventory classification."),
        ColumnDefinition("UOMCode", "VARCHAR", "Inventory unit of measure."),
        ColumnDefinition("IsActive", "BOOLEAN", "Whether the part is active."),
    ),
    "PartPlant": (
        ColumnDefinition("LeadTime", "BIGINT", "Planning lead time in days."),
        ColumnDefinition("MinOrderQty", "DECIMAL(18,4)", "Minimum order quantity."),
    ),
    "PartWhse": (
        ColumnDefinition("OnHandQty", "DECIMAL(18,4)", "Warehouse on-hand quantity."),
        ColumnDefinition(
            "AllocatedQty", "DECIMAL(18,4)", "Warehouse allocated quantity."
        ),
    ),
    "PartBin": (
        ColumnDefinition("OnHandQty", "DECIMAL(18,4)", "Bin on-hand quantity."),
        ColumnDefinition("LotNum", "VARCHAR", "Lot tracked in this bin.", True),
    ),
    "PartTran": (
        ColumnDefinition("PartNum", "VARCHAR", "Part affected by the transaction."),
        ColumnDefinition("Plant", "VARCHAR", "Plant where the transaction occurred."),
        ColumnDefinition("TranDate", "TIMESTAMP", "Inventory transaction timestamp."),
        ColumnDefinition("TranType", "VARCHAR", "Inventory transaction category."),
        ColumnDefinition(
            "TranQty", "DECIMAL(18,4)", "Signed inventory transaction quantity."
        ),
        ColumnDefinition(
            "WarehouseCode", "VARCHAR", "Warehouse where the transaction occurred."
        ),
    ),
    "Plant": (
        ColumnDefinition("Name", "VARCHAR", "Plant display name."),
        ColumnDefinition("CountryCode", "VARCHAR", "Plant country."),
    ),
    "Warehse": (
        ColumnDefinition("Plant", "VARCHAR", "Owning plant."),
        ColumnDefinition("Description", "VARCHAR", "Warehouse description."),
    ),
    "WhseBin": (
        ColumnDefinition("Plant", "VARCHAR", "Owning plant."),
        ColumnDefinition("Description", "VARCHAR", "Bin description."),
    ),
}

DEFAULT_EXTRAS = (
    ColumnDefinition("Description", "VARCHAR", "Human-readable description."),
    ColumnDefinition("IsActive", "BOOLEAN", "Whether this record is active."),
)

OPTIONAL_COLUMNS = {
    ("RcvDtl", "PORelNum"),
    ("APInvDtl", "PONum"),
    ("APInvDtl", "POLine"),
    ("APInvDtl", "PORelNum"),
    ("PartBin", "LotNum"),
}


def columns_for(table_name: str) -> tuple[ColumnDefinition, ...]:
    table = TABLE_BY_NAME[table_name]
    definitions: list[ColumnDefinition] = []
    seen: set[str] = set()
    for column_name in table.business_key:
        if column_name in seen:
            continue
        seen.add(column_name)
        definitions.append(
            ColumnDefinition(
                column_name,
                KEY_TYPES.get(column_name, "VARCHAR"),
                BASE_DESCRIPTIONS.get(
                    column_name, f"{column_name} business identifier."
                ),
                (table_name, column_name) in OPTIONAL_COLUMNS,
            )
        )
    for column in EXTRA_COLUMNS.get(table_name, DEFAULT_EXTRAS):
        if column.name not in seen:
            seen.add(column.name)
            definitions.append(column)
    definitions.extend(
        (
            ColumnDefinition("SysRowID", "VARCHAR", BASE_DESCRIPTIONS["SysRowID"]),
            ColumnDefinition("SysRevID", "BIGINT", BASE_DESCRIPTIONS["SysRevID"]),
        )
    )
    return tuple(definitions)


def _column_metadata() -> list[tuple[Any, ...]]:
    metadata: list[tuple[Any, ...]] = []
    for table in TABLES:
        bloated_hint = {"VendorNum", "BuyerID"} if table.name == "POHeader" else set()
        for column in columns_for(table.name):
            is_key_hint = (
                column.name in table.business_key or column.name in bloated_hint
            )
            metadata.append(
                (
                    "Erp",
                    table.name,
                    column.name,
                    column.data_type,
                    column.description,
                    column.nullable,
                    is_key_hint,
                    column.name in {"SysRowID", "SysRevID"},
                )
            )
    return metadata


def _default_value(column: ColumnDefinition) -> Any:
    if column.nullable:
        return None
    if column.data_type.startswith("DECIMAL"):
        return 0.0
    if column.data_type in {"BIGINT", "INTEGER"}:
        return 0
    if column.data_type == "BOOLEAN":
        return True
    if column.data_type == "DATE":
        return date(2026, 1, 1)
    if column.data_type == "TIMESTAMP":
        return datetime(2026, 1, 1)
    return "Sample"


def _materialize_rows(
    table_name: str, records: list[dict[str, Any]]
) -> list[tuple[Any, ...]]:
    columns = columns_for(table_name)
    result = []
    for index, record in enumerate(records, start=1):
        row = {column.name: _default_value(column) for column in columns}
        row.update(record)
        row["SysRowID"] = str(uuid.uuid5(NAMESPACE, f"{table_name}:{index}"))
        row["SysRevID"] = index
        result.append(tuple(row[column.name] for column in columns))
    return result


def _build_core_records(rng: random.Random) -> dict[str, list[dict[str, Any]]]:
    records: dict[str, list[dict[str, Any]]] = {name: [] for name in ALL_ERP_TABLES}
    vendors_by_company: dict[str, list[int]] = {}
    parts_by_company: dict[str, list[str]] = {}
    plants_by_company: dict[str, list[str]] = {}
    warehouses_by_company: dict[str, list[str]] = {}
    bins_by_company: dict[str, list[str]] = {}
    seen_unit_costs: set[float] = set()

    for company_index, company in enumerate(COMPANIES, start=1):
        vendors = list(range(1, VENDOR_COUNT_PER_COMPANY + 1))
        parts = [f"PART-{number:03d}" for number in range(1, PART_COUNT_PER_COMPANY + 1)]
        plants = [f"PLT-{company_index}-{number}" for number in range(1, PLANT_COUNT_PER_COMPANY + 1)]
        warehouses = [f"WH-{company_index}-{number}" for number in range(1, WAREHOUSE_COUNT_PER_COMPANY + 1)]
        vendors_by_company[company] = vendors
        parts_by_company[company] = parts
        plants_by_company[company] = plants
        warehouses_by_company[company] = warehouses
        bins_by_company[company] = list(BIN_CODES)

        for vendor_num in vendors:
            records["Vendor"].append(
                {
                    "Company": company,
                    "VendorNum": vendor_num,
                    "Name": f"{company} Supplier {vendor_num:02d}",
                    "CountryCode": "US" if vendor_num % 2 else "CA",
                    "IsActive": vendor_num != VENDOR_COUNT_PER_COMPANY,
                }
            )
        for part_index, part_num in enumerate(parts, start=1):
            records["Part"].append(
                {
                    "Company": company,
                    "PartNum": part_num,
                    "PartDescription": f"Procurement item {part_index}",
                    "ClassID": "RAW" if part_index % 2 else "MRO",
                    "UOMCode": "EA",
                    "IsActive": True,
                }
            )
        for plant_index, plant in enumerate(plants, start=1):
            records["Plant"].append(
                {
                    "Company": company,
                    "Plant": plant,
                    "Name": f"{company} Plant {plant_index}",
                    "CountryCode": "US",
                }
            )
        for warehouse_index, warehouse in enumerate(warehouses, start=1):
            plant = plants[(warehouse_index - 1) % len(plants)]
            records["Warehse"].append(
                {
                    "Company": company,
                    "WarehouseCode": warehouse,
                    "Plant": plant,
                    "Description": f"Warehouse {warehouse_index}",
                }
            )
            for bin_num in bins_by_company[company]:
                records["WhseBin"].append(
                    {
                        "Company": company,
                        "WarehouseCode": warehouse,
                        "BinNum": bin_num,
                        "Plant": plant,
                        "Description": f"Bin {bin_num}",
                    }
                )
        for part_num in parts:
            for plant in plants:
                records["PartPlant"].append(
                    {
                        "Company": company,
                        "PartNum": part_num,
                        "Plant": plant,
                        "LeadTime": rng.randint(2, 20),
                        "MinOrderQty": 1.0,
                    }
                )
            for warehouse in warehouses:
                records["PartWhse"].append(
                    {
                        "Company": company,
                        "PartNum": part_num,
                        "WarehouseCode": warehouse,
                        "OnHandQty": rng.randint(20, 500),
                        "AllocatedQty": rng.randint(0, 20),
                    }
                )
                for bin_num in bins_by_company[company][:2]:
                    records["PartBin"].append(
                        {
                            "Company": company,
                            "PartNum": part_num,
                            "WarehouseCode": warehouse,
                            "BinNum": bin_num,
                            "LotNum": None,
                            "OnHandQty": rng.randint(1, 90),
                        }
                    )

        company_rcv_dtl_start = len(records["RcvDtl"])
        company_ap_dtl_start = len(records["APInvDtl"])

        # Purchase order numbers intentionally repeat across companies.
        for po_offset in range(PO_COUNT_PER_COMPANY):
            po_num = 1001 + po_offset
            vendor_num = vendors[po_offset % (len(vendors) - 1)]
            buyer_id = f"B{po_offset % BUYER_COUNT_PER_COMPANY + 1}"
            order_date = date(2026, 1, 1) + timedelta(days=po_offset % 120)
            po_header = {
                "Company": company,
                "PONum": po_num,
                "VendorNum": vendor_num,
                "BuyerID": buyer_id,
                "OrderDate": order_date,
                "TermsCode": "NET30",
                "ShipViaCode": "GROUND",
                "OrderTotal": 0.0,
                "IsOpen": po_offset % 4 != 0,
            }
            records["POHeader"].append(po_header)
            po_total = 0.0
            for line_num in range(1, PO_LINES_PER_ORDER + 1):
                part_num = parts[(po_offset + line_num - 1) % len(parts)]
                order_qty = float(rng.randint(8, 60))
                unit_cost = round(rng.uniform(3.0, 120.0), 4)
                while unit_cost in seen_unit_costs:
                    unit_cost = round(unit_cost + 0.0001, 4)
                seen_unit_costs.add(unit_cost)
                po_total += order_qty * unit_cost
                records["PODetail"].append(
                    {
                        "Company": company,
                        "PONum": po_num,
                        "POLine": line_num,
                        "LineDesc": f"PO {po_num} line {line_num}",
                        "OrderQty": order_qty,
                        "UnitCost": unit_cost,
                        "LineType": "P",
                    }
                )

                # Every sixth line is a valid line with no releases.
                if (po_offset * PO_LINES_PER_ORDER + line_num) % 6 == 0:
                    continue
                release_count = 1 + ((po_offset + line_num) % 3)
                plant = plants[(po_offset + line_num) % len(plants)]
                for release_num in range(1, release_count + 1):
                    rel_qty = round(order_qty / release_count, 4)
                    due_date = order_date + timedelta(days=14 + release_num * 7)
                    records["PORel"].append(
                        {
                            "Company": company,
                            "PONum": po_num,
                            "POLine": line_num,
                            "PORelNum": release_num,
                            "DueDate": due_date,
                            "RelQty": rel_qty,
                            "Plant": plant,
                            "IsOpen": release_num == release_count,
                        }
                    )
                    # Several partial receipts and AP lines per release create a real
                    # independent-child fan-out trap for later validation phases.
                    receipt_count = 1 + ((po_offset + line_num + release_num) % 3)
                    for receipt_part in range(1, receipt_count + 1):
                        pack_slip = f"R-{company_index}-{po_num}-{line_num}-{release_num}-{receipt_part}"
                        pack_line = 1
                        receipt_date = due_date - timedelta(days=rng.randint(0, 5))
                        rcv_rel = (
                            None
                            if receipt_part == receipt_count
                            and (po_offset + line_num) % 7 == 0
                            else release_num
                        )
                        if receipt_part == 1:
                            records["RcvHead"].append(
                                {
                                    "Company": company,
                                    "PackSlip": pack_slip,
                                    "VendorNum": vendor_num,
                                    "ReceiptDate": receipt_date,
                                }
                            )
                        records["RcvDtl"].append(
                            {
                                "Company": company,
                                "PackSlip": pack_slip,
                                "PackLine": pack_line,
                                "PONum": po_num,
                                "POLine": line_num,
                                "PORelNum": rcv_rel,
                                "VendorNum": vendor_num,
                                "PartNum": part_num,
                                "ReceivedQty": round(rel_qty / receipt_count, 4),
                                "ReceiptDate": receipt_date,
                            }
                        )

                    invoice_num = f"I-{company_index}-{po_num}-{line_num}-{release_num}"
                    records["APInvHed"].append(
                        {
                            "Company": company,
                            "InvoiceNum": invoice_num,
                            "VendorNum": vendor_num,
                            "InvoiceDate": due_date + timedelta(days=2),
                            "InvoiceTotal": round(rel_qty * unit_cost, 4),
                            "IsPosted": True,
                        }
                    )
                    invoice_parts = 1 + ((po_offset + line_num + release_num) % 2)
                    for invoice_part in range(1, invoice_parts + 1):
                        records["APInvDtl"].append(
                            {
                                "Company": company,
                                "InvoiceNum": invoice_num,
                                "InvoiceLine": invoice_part,
                                "PONum": po_num,
                                "POLine": line_num,
                                "PORelNum": release_num,
                                "PartNum": part_num,
                                "ExtCost": round(
                                    rel_qty * unit_cost / invoice_parts, 4
                                ),
                                "VendorNum": vendor_num,
                            }
                        )
            po_header["OrderTotal"] = round(po_total, 4)

        # Deliberate source-quality anomalies: ~3% of receipt and invoice
        # details reference missing PO lines or inactive suppliers.
        valid_rcv_count = len(records["RcvDtl"]) - company_rcv_dtl_start
        valid_ap_count = len(records["APInvDtl"]) - company_ap_dtl_start
        rcv_orphan_count = max(3, round(valid_rcv_count * 0.03))
        ap_orphan_count = max(3, round(valid_ap_count * 0.03))
        for anomaly_index in range(1, rcv_orphan_count + 1):
            anomaly_pack = f"ORPHAN-{company_index}-{anomaly_index}"
            anomaly_date = date(2026, 4, 1) + timedelta(days=(anomaly_index - 1) % 60)
            records["RcvHead"].append(
                {
                    "Company": company,
                    "PackSlip": anomaly_pack,
                    "VendorNum": 999,
                    "ReceiptDate": anomaly_date,
                }
            )
            records["RcvDtl"].append(
                {
                    "Company": company,
                    "PackSlip": anomaly_pack,
                    "PackLine": 1,
                    "PONum": 999999,
                    "POLine": 99,
                    "PORelNum": None,
                    "VendorNum": 999,
                    "PartNum": "MISSING-PART",
                    "ReceivedQty": 2.0,
                    "ReceiptDate": anomaly_date,
                }
            )
        for anomaly_index in range(1, ap_orphan_count + 1):
            anomaly_date = date(2026, 4, 1) + timedelta(days=(anomaly_index - 1) % 60)
            orphan_invoice = f"ORPHAN-INV-{company_index}-{anomaly_index}"
            records["APInvHed"].append(
                {
                    "Company": company,
                    "InvoiceNum": orphan_invoice,
                    "VendorNum": 999,
                    "InvoiceDate": anomaly_date + timedelta(days=1),
                    "InvoiceTotal": 17.5,
                    "IsPosted": True,
                }
            )
            records["APInvDtl"].append(
                {
                    "Company": company,
                    "InvoiceNum": orphan_invoice,
                    "InvoiceLine": 1,
                    "PONum": 999999,
                    "POLine": 99,
                    "PORelNum": None,
                    "PartNum": "MISSING-PART",
                    "ExtCost": 17.5,
                    "VendorNum": 999,
                }
            )

    for company in COMPANIES:
        parts = parts_by_company[company]
        plants = plants_by_company[company]
        warehouses = warehouses_by_company[company]
        for tran_num in range(1, PART_TRAN_COUNT_PER_COMPANY + 1):
            records["PartTran"].append(
                {
                    "Company": company,
                    "TranNum": tran_num,
                    "PartNum": parts[(tran_num - 1) % len(parts)],
                    "Plant": plants[(tran_num - 1) % len(plants)],
                    "TranDate": datetime(2026, 1, 1) + timedelta(hours=tran_num * 3),
                    "TranType": ("PUR-STK", "STK-MTL", "ADJ")[tran_num % 3],
                    "TranQty": round(rng.uniform(-12, 35), 4),
                    "WarehouseCode": warehouses[(tran_num - 1) % len(warehouses)],
                }
            )

    return records


def _build_secondary_records(
    records: dict[str, list[dict[str, Any]]], rng: random.Random
) -> None:
    for company_index, company in enumerate(COMPANIES, start=1):
        for vendor_num in range(1, VENDOR_COUNT_PER_COMPANY + 1):
            for offset in range(3):
                part_idx = ((vendor_num + offset - 1) % PART_COUNT_PER_COMPANY) + 1
                records["VendPart"].append(
                    {
                        "Company": company,
                        "VendorNum": vendor_num,
                        "PartNum": f"PART-{part_idx:03d}",
                    }
                )
            records["VendorPP"].append(
                {"Company": company, "VendorNum": vendor_num, "PurPoint": "MAIN"}
            )
        for buyer_num in range(1, BUYER_COUNT_PER_COMPANY + 1):
            records["Buyer"].append({"Company": company, "BuyerID": f"B{buyer_num}"})
        records["PartClass"].extend(
            [
                {"Company": company, "ClassID": "RAW"},
                {"Company": company, "ClassID": "MRO"},
            ]
        )
        records["ProdGrup"].extend(
            [
                {"Company": company, "ProdCode": "STOCK"},
                {"Company": company, "ProdCode": "SERVICE"},
            ]
        )
        for part_number in range(1, PART_COUNT_PER_COMPANY + 1):
            part = f"PART-{part_number:03d}"
            records["PartCost"].append(
                {"Company": company, "PartNum": part, "CostID": "STD"}
            )
            records["PartUOM"].append(
                {"Company": company, "PartNum": part, "UOMCode": "EA"}
            )
            for lot_suffix in ("A", "B"):
                records["PartLot"].append(
                    {
                        "Company": company,
                        "PartNum": part,
                        "LotNum": f"LOT-{part_number:03d}-{lot_suffix}",
                    }
                )
            for alloc_idx in range(1, 3):
                records["PartAlloc"].append(
                    {
                        "Company": company,
                        "PartNum": part,
                        "WarehouseCode": f"WH-{company_index}-{((part_number + alloc_idx - 2) % WAREHOUSE_COUNT_PER_COMPANY) + 1}",
                        "BinNum": "A-01",
                        "AllocID": alloc_idx,
                    }
                )
            for demand_idx in range(1, 4):
                records["PartDtl"].append(
                    {
                        "Company": company,
                        "PartNum": part,
                        "Plant": f"PLT-{company_index}-{((part_number + demand_idx - 2) % PLANT_COUNT_PER_COMPANY) + 1}",
                        "DemandType": "PO",
                        "DemandNum": str(1001 + ((part_number + demand_idx) % PO_COUNT_PER_COMPANY)),
                        "DemandLine": demand_idx,
                    }
                )
            for plant_idx in range(1, 3):
                records["PlantWhse"].append(
                    {
                        "Company": company,
                        "PartNum": part,
                        "Plant": f"PLT-{company_index}-{plant_idx}",
                        "WarehouseCode": f"WH-{company_index}-{plant_idx}",
                    }
                )
            for rev_code in ("A", "B"):
                records["PartRev"].append(
                    {"Company": company, "PartNum": part, "RevisionNum": rev_code}
                )
                for mtl_seq in range(1, 4):
                    records["PartMtl"].append(
                        {
                            "Company": company,
                            "PartNum": part,
                            "RevisionNum": rev_code,
                            "MtlSeq": mtl_seq,
                        }
                    )
        for warehouse_number in range(1, WAREHOUSE_COUNT_PER_COMPANY + 1):
            warehouse = f"WH-{company_index}-{warehouse_number}"
            for zone_id in ("PICK", "BULK"):
                records["WhseZone"].append(
                    {"Company": company, "WarehouseCode": warehouse, "ZoneID": zone_id}
                )
        for dmr_num in range(1, DMR_COUNT_PER_COMPANY + 1):
            records["DMRHead"].append(
                {"Company": company, "DMRNum": company_index * 100 + dmr_num}
            )
            records["DMRActn"].append(
                {
                    "Company": company,
                    "DMRNum": company_index * 100 + dmr_num,
                    "ActionNum": 1,
                }
            )
            records["NonConf"].append(
                {"Company": company, "NonConfNum": company_index * 1000 + dmr_num}
            )
        for doc_idx in range(SECONDARY_DOC_COUNT_PER_COMPANY):
            po_num = 1001 + doc_idx
            records["APInvExp"].append(
                {
                    "Company": company,
                    "InvoiceNum": f"I-{company_index}-{po_num}-1-1",
                    "InvoiceLine": 1,
                    "ExpNum": 1,
                }
            )
            records["APInvTax"].append(
                {
                    "Company": company,
                    "InvoiceNum": f"I-{company_index}-{po_num}-1-1",
                    "InvoiceLine": 1,
                    "TaxCode": "TAX",
                }
            )
            records["APTran"].append(
                {"Company": company, "TranNum": company_index * 10000 + doc_idx + 1}
            )
            records["PurReq"].append(
                {"Company": company, "ReqNum": company_index * 1000 + doc_idx + 1}
            )
            for req_line in range(1, 4):
                records["PurReqLine"].append(
                    {
                        "Company": company,
                        "ReqNum": company_index * 1000 + doc_idx + 1,
                        "ReqLine": req_line,
                    }
                )
            records["CheckHed"].append(
                {
                    "Company": company,
                    "CheckNum": f"CHK-{company_index}-{doc_idx + 1:03d}",
                }
            )
        records["PurTerms"].append({"Company": company, "TermsCode": "NET30"})
        records["UOM"].append({"Company": company, "UOMCode": "EA"})
        records["UOMClass"].append({"Company": company, "ClassID": "COUNT"})
        records["Currency"].extend(
            [
                {"Company": company, "CurrencyCode": "USD"},
                {"Company": company, "CurrencyCode": "CAD"},
            ]
        )
        records["Country"].extend(
            [
                {"Company": company, "CountryCode": "US"},
                {"Company": company, "CountryCode": "CA"},
            ]
        )
        records["ShipVia"].append({"Company": company, "ShipViaCode": "GROUND"})

    # SerialNo and WhseGroup intentionally have full schema and no rows.
    records["SerialNo"] = []
    records["WhseGroup"] = []


def _create_schema(connection: duckdb.DuckDBPyConnection) -> None:
    connection.execute('CREATE SCHEMA "Erp"')
    connection.execute('CREATE SCHEMA "Ice"')
    for table in TABLES:
        column_definitions = []
        for column in columns_for(table.name):
            nullable = "" if column.nullable else " NOT NULL"
            column_definitions.append(
                f"{quote_identifier(column.name)} {column.data_type}{nullable}"
            )
        statement = (
            f"CREATE TABLE Erp.{quote_identifier(table.name)} "
            f"({', '.join(column_definitions)})"
        )
        connection.execute(statement)

    connection.execute(
        """
        CREATE TABLE Ice.TableAttribute (
            SchemaName VARCHAR NOT NULL,
            TableName VARCHAR NOT NULL,
            Module VARCHAR NOT NULL,
            Priority INTEGER NOT NULL,
            TableDescription VARCHAR NOT NULL,
            ExpectedGrainHint VARCHAR NOT NULL,
            IsSystemTable BOOLEAN NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE Ice.ColumnAttribute (
            SchemaName VARCHAR NOT NULL,
            TableName VARCHAR NOT NULL,
            ColumnName VARCHAR NOT NULL,
            DataType VARCHAR NOT NULL,
            ColumnDescription VARCHAR NOT NULL,
            IsNullableHint BOOLEAN NOT NULL,
            IsDeclaredKeyHint BOOLEAN NOT NULL,
            IsSystemColumn BOOLEAN NOT NULL
        )
        """
    )


def _insert_rows(
    connection: duckdb.DuckDBPyConnection,
    schema: str,
    table_name: str,
    rows: list[tuple[Any, ...]],
    batch_size: int = 500,
) -> None:
    if not rows:
        return
    column_count = len(rows[0])
    row_placeholder = f"({', '.join('?' for _ in range(column_count))})"
    target = f"{quote_identifier(schema)}.{quote_identifier(table_name)}"
    for start in range(0, len(rows), batch_size):
        batch = rows[start : start + batch_size]
        values_clause = ", ".join(row_placeholder for _ in batch)
        params = [value for row in batch for value in row]
        connection.execute(f"INSERT INTO {target} VALUES {values_clause}", params)


def _validate_seed(connection: duckdb.DuckDBPyConnection) -> None:
    erp_count = connection.execute(
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'Erp'"
    ).fetchone()[0]
    ice_count = connection.execute(
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'Ice'"
    ).fetchone()[0]
    if erp_count != 47 or ice_count != 2:
        raise RuntimeError(
            f"Expected 47 Erp + 2 Ice tables, got {erp_count} + {ice_count}"
        )

    if (
        connection.execute("SELECT COUNT(*) FROM Erp.SerialNo").fetchone()[0] != 0
        or connection.execute("SELECT COUNT(*) FROM Erp.WhseGroup").fetchone()[0] != 0
    ):
        raise RuntimeError(
            "SerialNo and WhseGroup must be seeded as empty relevant tables"
        )

    duplicates = connection.execute(
        """
        SELECT COUNT(*) FROM (
            SELECT PONum FROM Erp.POHeader GROUP BY PONum HAVING COUNT(*) > 1
        )
        """
    ).fetchone()[0]
    if duplicates == 0:
        raise RuntimeError("POHeader must contain PONum collisions across companies")
    invalid_key_groups = connection.execute(
        """
        SELECT COUNT(*) FROM (
            SELECT Company, PONum FROM Erp.POHeader
            GROUP BY Company, PONum HAVING COUNT(*) > 1
        )
        """
    ).fetchone()[0]
    if invalid_key_groups != 0:
        raise RuntimeError("Company + PONum must be unique in POHeader")


def seed_sample_database(database_path: str | Path) -> dict[str, Any]:
    destination = Path(database_path).expanduser().resolve()
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = destination.with_name(f"{destination.stem}.building.duckdb")
    if temporary_path.exists():
        temporary_path.unlink()

    rng = random.Random(SEED)
    records = _build_core_records(rng)
    _build_secondary_records(records, rng)

    connection = duckdb.connect(str(temporary_path))
    try:
        _create_schema(connection)
        table_metadata = [
            (
                "Erp",
                table.name,
                table.module,
                table.priority,
                table.description,
                table.grain,
                False,
            )
            for table in TABLES
        ]
        _insert_rows(connection, "Ice", "TableAttribute", table_metadata)
        _insert_rows(connection, "Ice", "ColumnAttribute", _column_metadata())

        row_counts: dict[str, int] = {}
        for table_name in ALL_ERP_TABLES:
            rows = _materialize_rows(table_name, records[table_name])
            _insert_rows(connection, "Erp", table_name, rows)
            row_counts[table_name] = len(rows)

        _validate_seed(connection)
    finally:
        connection.close()

    os.replace(temporary_path, destination)
    return {
        "database_path": str(destination),
        "seed": SEED,
        "erp_table_count": 47,
        "ice_table_count": len(ICE_TABLES),
        "column_metadata_count": len(_column_metadata()),
        "row_counts": row_counts,
    }


def get_catalog(database_path: str | Path) -> dict[str, Any]:
    path = Path(database_path).expanduser().resolve()
    if not path.exists():
        return {
            "seeded": False,
            "database_path": str(path),
            "erp_table_count": 47,
            "ice_table_count": 2,
            "tables": [
                {
                    "schema": "Erp",
                    "name": table.name,
                    "module": table.module,
                    "priority": table.priority,
                    "description": table.description,
                    "grain": table.grain,
                    "row_count": None,
                }
                for table in TABLES
            ],
            "metadata_tables": list(ICE_TABLES),
        }

    connection = connect_read_only(str(path))
    try:
        descriptions = {
            (schema, table_name): (module, priority, description, grain)
            for schema, table_name, module, priority, description, grain in connection.execute(
                """
                SELECT SchemaName, TableName, Module, Priority,
                       TableDescription, ExpectedGrainHint
                FROM Ice.TableAttribute
                """
            ).fetchall()
        }
        tables = []
        for table in TABLES:
            module, priority, description, grain = descriptions[("Erp", table.name)]
            row_count = connection.execute(
                f"SELECT COUNT(*) FROM Erp.{quote_identifier(table.name)}"
            ).fetchone()[0]
            tables.append(
                {
                    "schema": "Erp",
                    "name": table.name,
                    "module": module,
                    "priority": priority,
                    "description": description,
                    "grain": grain,
                    "row_count": row_count,
                }
            )
    finally:
        connection.close()
    return {
        "seeded": True,
        "database_path": str(path),
        "erp_table_count": 47,
        "ice_table_count": 2,
        "tables": tables,
        "metadata_tables": list(ICE_TABLES),
    }


def read_table_metadata(
    database_path: str | Path, table_names: list[str], include_ice_metadata: bool
) -> dict[str, Any]:
    allowed_tables = set(ALL_ERP_TABLES)
    if not table_names or not set(table_names).issubset(allowed_tables):
        raise ValueError("Scope contains unknown or empty ERP table selection")
    connection = connect_read_only(str(Path(database_path).resolve()))
    try:
        result: dict[str, Any] = {
            "tables": [],
            "metadata_enriched": include_ice_metadata,
        }
        for table_name in table_names:
            table = TABLE_BY_NAME[table_name]
            columns = connection.execute(
                """
                SELECT column_name, data_type, is_nullable
                FROM information_schema.columns
                WHERE table_schema = 'Erp' AND table_name = ?
                ORDER BY ordinal_position
                """,
                [table_name],
            ).fetchall()
            if not columns:
                raise ValueError(f"ERP table {table_name} is missing from DuckDB")
            module = table.module
            priority = table.priority
            description = table.description
            grain_hint = table.grain
            if include_ice_metadata:
                ice_table = connection.execute(
                    """
                    SELECT Module, Priority, TableDescription, ExpectedGrainHint
                    FROM Ice.TableAttribute
                    WHERE SchemaName = 'Erp' AND TableName = ?
                    """,
                    [table_name],
                ).fetchone()
                if ice_table is None:
                    raise ValueError(
                        f"Ice metadata is missing for ERP table {table_name}"
                    )
                module, priority, description, grain_hint = ice_table
            row_count = connection.execute(
                f"SELECT COUNT(*) FROM Erp.{quote_identifier(table_name)}"
            ).fetchone()[0]
            constraint_rows = connection.execute(
                """
                SELECT constraint_type, constraint_name, constraint_column_names,
                       referenced_table, referenced_column_names
                FROM duckdb_constraints()
                WHERE schema_name = 'Erp' AND table_name = ?
                  AND constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY', 'UNIQUE')
                ORDER BY constraint_type, constraint_name
                """,
                [table_name],
            ).fetchall()
            declared_constraints = {
                "primary_keys": [],
                "foreign_keys": [],
                "unique_constraints": [],
            }
            for (
                constraint_type,
                constraint_name,
                constraint_columns,
                referenced_table,
                referenced_columns,
            ) in constraint_rows:
                constraint = {
                    "name": constraint_name,
                    "columns": constraint_columns or [],
                }
                if constraint_type == "PRIMARY KEY":
                    declared_constraints["primary_keys"].append(constraint)
                elif constraint_type == "FOREIGN KEY":
                    declared_constraints["foreign_keys"].append(
                        {
                            **constraint,
                            "referenced_table": referenced_table,
                            "referenced_columns": referenced_columns or [],
                        }
                    )
                else:
                    declared_constraints["unique_constraints"].append(constraint)
            entry: dict[str, Any] = {
                "schema": "Erp",
                "name": table.name,
                "module": module,
                "priority": priority,
                "grain_hint": grain_hint,
                "columns": [
                    {
                        "name": column_name,
                        "data_type": data_type,
                        "is_nullable": is_nullable == "YES",
                    }
                    for column_name, data_type, is_nullable in columns
                ],
                "row_count": row_count,
                "declared_constraints": declared_constraints,
            }
            if include_ice_metadata:
                entry["description"] = description
                entry["column_descriptions"] = [
                    {
                        "column": column_name,
                        "data_type": data_type,
                        "description": description,
                        "nullable_hint": nullable_hint,
                        "declared_key_hint": declared_key,
                        "system_column": system_column,
                    }
                    for column_name, data_type, description, nullable_hint, declared_key, system_column in connection.execute(
                        """
                        SELECT ColumnName, DataType, ColumnDescription,
                               IsNullableHint,
                               IsDeclaredKeyHint, IsSystemColumn
                        FROM Ice.ColumnAttribute
                        WHERE SchemaName = 'Erp' AND TableName = ?
                        ORDER BY ColumnName
                        """,
                        [table_name],
                    ).fetchall()
                ]
            result["tables"].append(entry)
        return result
    finally:
        connection.close()
