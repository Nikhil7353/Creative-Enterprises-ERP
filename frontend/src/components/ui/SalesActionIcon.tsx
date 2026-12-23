import {
  CalendarCheck, CalendarClock, CalendarPlus, Edit2, Eye, Mail, MessageSquare,
  MoreHorizontal, PhoneCall, Trash2,
} from 'lucide-react';
import { WhatsAppIcon } from './WhatsAppIcon';

const icons = {
  more: [MoreHorizontal, 'currentColor'],
  view: [Eye, '#1d4ed8'],
  edit: [Edit2, '#1d4ed8'],
  delete: [Trash2, 'currentColor'],
  call: [PhoneCall, '#0f766e'],
  email: [Mail, '#f97316'],
  schedule: [CalendarPlus, '#f97316'],
  reschedule: [CalendarClock, '#f97316'],
  complete: [CalendarCheck, '#15803d'],
  remark: [MessageSquare, '#1d4ed8'],
} as const;

export function SalesActionIcon({ action }: { action: keyof typeof icons | 'whatsapp' }) {
  if (action === 'whatsapp') return <WhatsAppIcon />;
  const [Icon, color] = icons[action];
  return <Icon size={16} color={color} aria-hidden="true" />;
}
