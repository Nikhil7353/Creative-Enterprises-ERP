/** Small time helpers shared by the Admin IndiaMART page and the Sales leads list. */

export function clockTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

export function shortDateTime(iso: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const yesterday = new Date(today.getTime() - 86_400_000).toDateString() === d.toDateString();
  if (sameDay) return `Today, ${clockTime(iso)}`;
  if (yesterday) return `Yesterday, ${clockTime(iso)}`;
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export function minutesText(mins: number) {
  if (mins < 1) return 'under a minute';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 24) return m ? `${h}h ${m}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'}`;
}

export function agoText(iso: string, now = Date.now()) {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  return mins < 1 ? 'just now' : `${minutesText(mins)} ago`;
}

/** "Call by 3:45 PM" while there is time, "Late by 1h 10m" after the deadline. */
export function callByText(dueIso: string, now = Date.now()) {
  const due = new Date(dueIso).getTime();
  if (now < due) {
    const sameDay = new Date(dueIso).toDateString() === new Date(now).toDateString();
    return { late: false, text: `Call by ${sameDay ? clockTime(dueIso) : shortDateTime(dueIso)}` };
  }
  return { late: true, text: `Late by ${minutesText(Math.round((now - due) / 60_000))}` };
}
