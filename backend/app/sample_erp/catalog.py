from dataclasses import dataclass


@dataclass(frozen=True)
class TableDefinition:
    name: str
    module: str
    priority: int
    grain: str
    business_key: tuple[str, ...]

    @property
    def description(self) -> str:
        return f"{self.name} stores {self.grain.lower()}."


TABLES = (
    TableDefinition(
        "POHeader", "Purchasing", 1, "One purchase order", ("Company", "PONum")
    ),
    TableDefinition(
        "PODetail",
        "Purchasing",
        1,
        "One purchase order line",
        ("Company", "PONum", "POLine"),
    ),
    TableDefinition(
        "PORel",
        "Purchasing",
        1,
        "One PO line release",
        ("Company", "PONum", "POLine", "PORelNum"),
    ),
    TableDefinition(
        "Vendor", "Purchasing", 1, "One supplier", ("Company", "VendorNum")
    ),
    TableDefinition(
        "RcvHead", "Receiving", 1, "One receipt header", ("Company", "PackSlip")
    ),
    TableDefinition(
        "RcvDtl",
        "Receiving",
        1,
        "One receipt line",
        ("Company", "PackSlip", "PackLine"),
    ),
    TableDefinition(
        "APInvHed",
        "Accounts Payable",
        1,
        "One supplier invoice header",
        ("Company", "InvoiceNum"),
    ),
    TableDefinition(
        "APInvDtl",
        "Accounts Payable",
        1,
        "One supplier invoice line",
        ("Company", "InvoiceNum", "InvoiceLine"),
    ),
    TableDefinition(
        "Part", "Inventory", 1, "One part/item master", ("Company", "PartNum")
    ),
    TableDefinition(
        "PartPlant",
        "Inventory",
        1,
        "One part per plant",
        ("Company", "PartNum", "Plant"),
    ),
    TableDefinition(
        "PartWhse",
        "Inventory",
        1,
        "One part per warehouse",
        ("Company", "PartNum", "WarehouseCode"),
    ),
    TableDefinition(
        "PartBin",
        "Inventory",
        1,
        "One part/bin/lot/dimension balance",
        ("Company", "PartNum", "WarehouseCode", "BinNum", "LotNum"),
    ),
    TableDefinition(
        "PartTran", "Inventory", 1, "One inventory transaction", ("Company", "TranNum")
    ),
    TableDefinition("Plant", "Master Data", 1, "One plant", ("Company", "Plant")),
    TableDefinition(
        "Warehse", "Master Data", 1, "One warehouse", ("Company", "WarehouseCode")
    ),
    TableDefinition(
        "WhseBin",
        "Master Data",
        1,
        "One bin within a warehouse",
        ("Company", "WarehouseCode", "BinNum"),
    ),
    TableDefinition(
        "VendPart",
        "Purchasing",
        2,
        "One supplier-part relationship",
        ("Company", "VendorNum", "PartNum"),
    ),
    TableDefinition(
        "VendorPP",
        "Purchasing",
        2,
        "One supplier purchasing point",
        ("Company", "VendorNum", "PurPoint"),
    ),
    TableDefinition("Buyer", "Purchasing", 2, "One buyer", ("Company", "BuyerID")),
    TableDefinition(
        "PartClass", "Inventory", 2, "One part classification", ("Company", "ClassID")
    ),
    TableDefinition(
        "ProdGrup", "Inventory", 2, "One product group", ("Company", "ProdCode")
    ),
    TableDefinition(
        "PartCost",
        "Costing",
        2,
        "One part/cost ID record",
        ("Company", "PartNum", "CostID"),
    ),
    TableDefinition(
        "PartUOM",
        "Inventory",
        2,
        "One part/UOM relationship",
        ("Company", "PartNum", "UOMCode"),
    ),
    TableDefinition(
        "PartDtl",
        "Planning",
        2,
        "One supply/demand detail",
        ("Company", "PartNum", "Plant", "DemandType", "DemandNum", "DemandLine"),
    ),
    TableDefinition(
        "PlantWhse",
        "Inventory",
        2,
        "One part/plant/warehouse association",
        ("Company", "PartNum", "Plant", "WarehouseCode"),
    ),
    TableDefinition(
        "PartLot",
        "Inventory",
        2,
        "One lot for a part",
        ("Company", "PartNum", "LotNum"),
    ),
    TableDefinition(
        "SerialNo",
        "Inventory",
        2,
        "One serialized part record",
        ("Company", "PartNum", "SerialNumber"),
    ),
    TableDefinition(
        "PartAlloc",
        "Inventory",
        2,
        "One inventory allocation",
        ("Company", "PartNum", "WarehouseCode", "BinNum", "AllocID"),
    ),
    TableDefinition(
        "WhseZone",
        "Warehouse",
        2,
        "One zone within a warehouse",
        ("Company", "WarehouseCode", "ZoneID"),
    ),
    TableDefinition(
        "DMRHead", "Quality", 2, "One discrepant material report", ("Company", "DMRNum")
    ),
    TableDefinition(
        "DMRActn",
        "Quality",
        2,
        "One action against a DMR",
        ("Company", "DMRNum", "ActionNum"),
    ),
    TableDefinition(
        "NonConf", "Quality", 2, "One non-conformance", ("Company", "NonConfNum")
    ),
    TableDefinition(
        "APInvExp",
        "Accounts Payable",
        2,
        "One invoice expense distribution",
        ("Company", "InvoiceNum", "InvoiceLine", "ExpNum"),
    ),
    TableDefinition(
        "APInvTax",
        "Accounts Payable",
        2,
        "One invoice tax detail",
        ("Company", "InvoiceNum", "InvoiceLine", "TaxCode"),
    ),
    TableDefinition(
        "APTran",
        "Accounts Payable",
        2,
        "One AP financial transaction",
        ("Company", "TranNum"),
    ),
    TableDefinition(
        "PurReq",
        "Procurement",
        3,
        "One purchase requisition header",
        ("Company", "ReqNum"),
    ),
    TableDefinition(
        "PurReqLine",
        "Procurement",
        3,
        "One requisition line",
        ("Company", "ReqNum", "ReqLine"),
    ),
    TableDefinition(
        "PurTerms", "Master Data", 3, "One payment term", ("Company", "TermsCode")
    ),
    TableDefinition(
        "CheckHed",
        "Accounts Payable",
        3,
        "One supplier payment/check header",
        ("Company", "CheckNum"),
    ),
    TableDefinition(
        "PartRev",
        "Engineering",
        3,
        "One part revision",
        ("Company", "PartNum", "RevisionNum"),
    ),
    TableDefinition(
        "PartMtl",
        "Engineering",
        3,
        "One BOM component line",
        ("Company", "PartNum", "RevisionNum", "MtlSeq"),
    ),
    TableDefinition(
        "UOM",
        "Master Data",
        3,
        "One unit-of-measure definition",
        ("Company", "UOMCode"),
    ),
    TableDefinition(
        "UOMClass", "Master Data", 3, "One UOM class", ("Company", "ClassID")
    ),
    TableDefinition(
        "Currency",
        "Master Data",
        3,
        "One currency definition",
        ("Company", "CurrencyCode"),
    ),
    TableDefinition(
        "Country", "Master Data", 3, "One country reference", ("Company", "CountryCode")
    ),
    TableDefinition(
        "ShipVia", "Master Data", 3, "One shipping method", ("Company", "ShipViaCode")
    ),
    TableDefinition(
        "WhseGroup",
        "Warehouse",
        3,
        "One warehouse grouping/configuration record",
        ("Company", "GroupCode"),
    ),
)

ICE_TABLES = ("TableAttribute", "ColumnAttribute")
COMPANIES = ("COMP01", "COMP02")

TABLE_BY_NAME = {table.name: table for table in TABLES}
PRIORITY_1_TABLES = tuple(table.name for table in TABLES if table.priority == 1)
PRIORITY_1_2_TABLES = tuple(table.name for table in TABLES if table.priority <= 2)
ALL_ERP_TABLES = tuple(table.name for table in TABLES)


def quote_identifier(value: str) -> str:
    if not value.replace("_", "").isalnum():
        raise ValueError(f"Invalid SQL identifier: {value!r}")
    return '"' + value.replace('"', '""') + '"'
