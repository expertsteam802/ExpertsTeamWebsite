-- Permit common text and source-code attachments in private direct messages.
-- Keep the allow-list narrow; arbitrary binary uploads remain blocked.
UPDATE storage.buckets
SET allowed_mime_types = ARRAY[
  'image/jpeg','image/png','image/webp','image/gif',
  'audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/wav','audio/x-wav',
  'text/plain','text/markdown','application/json','application/javascript',
  'text/javascript','text/css','text/html','text/csv','application/xml',
  'text/xml','application/sql','text/x-python','application/x-yaml',
  'text/yaml','application/x-sh'
]
WHERE id = 'direct-messages';
