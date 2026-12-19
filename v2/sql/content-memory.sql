WITH pool AS (
  SELECT a.title, a.source, a.url, a.category, a.value_score,
         a.published_at::date          AS published,
         left(s.key_findings, 700)     AS key_findings,
         left(s.takeaway, 300)         AS takeaway,
         row_number() OVER (PARTITION BY a.category, a.source
                            ORDER BY a.value_score DESC NULLS LAST,
                                     a.published_at DESC) AS rn_src
  FROM summaries s JOIN articles a ON a.id = s.article_id
  WHERE s.status = 'ok' AND a.reject_reason = ''
    AND s.key_findings NOT ILIKE '%no concrete findings%'
    AND length(s.key_findings) > 120
    AND a.published_at > now() - interval '60 days'
), capped AS (
  SELECT *, row_number() OVER (PARTITION BY category
                               ORDER BY value_score DESC NULLS LAST,
                                        published DESC) AS rn
  FROM pool WHERE rn_src <= 3
)
SELECT
  (SELECT COALESCE(json_agg(x ORDER BY x.category, x.rn), '[]'::json)
   FROM (SELECT title, source, url, category, published, key_findings, takeaway, rn
         FROM capped WHERE rn <= 8) x) AS facts,
  (SELECT COALESCE(json_agg(y), '[]'::json)
   FROM (SELECT r.finished_at::date AS day, left(r.insight, 900) AS insight
         FROM runs r WHERE r.insufficient = false
         ORDER BY r.finished_at DESC LIMIT 6) y) AS insights;
