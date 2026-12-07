-- D-910: the online web keeps each profile's keys in private.api_keys (sealed under the server's KEK, per org). The
-- voice key (ElevenLabs) gets its own slot, as on the desktop (D-556): provider 'voice:<name>'.
alter table private.api_keys drop constraint if exists api_keys_provider_check;
alter table private.api_keys add constraint api_keys_provider_check
  check (provider ~ '^(anthropic|openai|mcp:[a-z0-9][a-z0-9_-]{0,63}|research:[a-z0-9][a-z0-9_-]{0,63}|voice:[a-z0-9][a-z0-9_-]{0,63})$');
