-- The book's default sort pages by (updated_at, id) with a keyset cursor that
-- the server round-trips through a JavaScript Date, which keeps milliseconds.
-- At microsecond precision, policies updated within one millisecond (a
-- statement import touches hundreds) fell between two pages: rows were lost
-- or repeated. The sort key is stored at the precision the cursor carries.
ALTER TABLE public.policies ALTER COLUMN updated_at TYPE timestamptz(3);
