-- 2.31 (ITH-225) — "Tickets that look fixed": drop suggestions for tickets that are already resolved / closed. Re-runnable.
UPDATE public.ticket_close_suggestions s SET status = 'Expired', decided_at = now(), decision_note = 'Ticket already resolved / closed'
  FROM public.itsm_incidents i
 WHERE i.id = s.incident_id AND s.status = 'Open' AND (i.status IN ('Resolved', 'Closed', 'Cancelled') OR NOT i.is_active);
