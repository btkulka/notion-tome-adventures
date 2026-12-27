UPDATE content_tables
SET schema = json_set(schema, '$."Player Text"', json('{"id":"player_text","name":"Player Text","type":"rich_text","rich_text":{}}'))
WHERE key = 'journal_entries';
