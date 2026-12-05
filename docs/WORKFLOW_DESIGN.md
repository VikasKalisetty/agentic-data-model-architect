# Workflow Design

The LangGraph workflow includes scope validation, metadata discovery, profiling, classification, key discovery, relationship and optionality analysis, grain classification, dimensional modeling, fan-out validation, HITL review, T-SQL generation, validation, and packaging.

All workflow transitions and node states must originate from backend execution events. Every agent produces a versioned artifact that can be inspected from the workflow canvas.
