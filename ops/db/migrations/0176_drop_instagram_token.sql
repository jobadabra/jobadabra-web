-- Meta's newer login gives a token that never expires (shared/instagram-token.js), so no renewed copy is kept. The table was added by 0175 the same day and never held a row.
DROP TABLE IF EXISTS instagram_token;
