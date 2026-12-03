-- ============================================================================
-- AgentPlus Gate :: 0003_gateway_status_approved
-- Adds the missing 'approved' state. A gateway is approved by its owner before
-- the agent has ever reported a heartbeat; 'online'/'offline' are exclusively
-- agent-reported. Phase 1 test suite caught this gap.
-- ============================================================================
alter type gate_gateway_status add value if not exists 'approved' before 'online';
