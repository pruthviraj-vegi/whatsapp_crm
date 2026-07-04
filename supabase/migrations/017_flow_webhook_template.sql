-- ============================================================
-- 017_flow_webhook_template.sql
--
-- Adds 'send_webhook' and 'send_template' to the flow_nodes
-- node_type CHECK constraint so the two new node types can be
-- persisted. Node config shape lives in JSONB and is validated
-- by the TS validator + runtime types, not the DB.
--
-- Uses the same drop-and-recreate pattern as 016_flow_media.sql.
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE flow_nodes
  DROP CONSTRAINT IF EXISTS flow_nodes_node_type_check;

ALTER TABLE flow_nodes
  ADD CONSTRAINT flow_nodes_node_type_check
  CHECK (node_type IN (
    'start',
    'send_buttons',
    'send_list',
    'send_message',
    'send_media',
    'send_template',
    'collect_input',
    'condition',
    'set_tag',
    'send_webhook',
    'handoff',
    'http_fetch',
    'end'
  ));
