-- User-controlled persistent memory notes for Expert Intelligence.
alter table public.ai_chat_preferences
  add column if not exists memory_notes text not null default ''
  check (char_length(memory_notes) <= 8000);
