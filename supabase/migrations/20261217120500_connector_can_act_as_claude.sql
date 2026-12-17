-- Let the admin connection switch into claude_agent (`set local role claude_agent`) so Claude,
-- working through the Supabase connector, can hold itself to the same limits as the claude_agent login.
grant claude_agent to postgres with inherit false, set true;
