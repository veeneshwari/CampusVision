import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  BookOpenCheck,
  Briefcase,
  Building2,
  CalendarDays,
  Command,
  DoorOpen,
  Search,
  UserCheck,
  UtensilsCrossed,
  Wrench,
  X,
} from 'lucide-react';
import {
  ROLE_LABELS,
  type CampusEvent,
  type CanteenMenuItem,
  type Classroom,
  type Complaint,
  type GatePass,
  type LibraryBook,
  type ModuleKey,
  type PlacementDrive,
  type SyllabusUnit,
  type UserProfile,
  type UserRole,
} from '../../types/visioncampus.ts';

interface NavEntry {
  key: ModuleKey;
  label: string;
  roles: UserRole[];
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  userRole: UserRole;
  navItems: NavEntry[];
  classrooms: Classroom[];
  gatePasses: GatePass[];
  events: CampusEvent[];
  complaints: Complaint[];
  libraryBooks?: LibraryBook[];
  canteenMenu?: CanteenMenuItem[];
  placementDrives?: PlacementDrive[];
  syllabusUnits?: SyllabusUnit[];
  usersList: UserProfile[];
  onNavigate: (mod: ModuleKey) => void;
  onSwitchRole?: (email: string) => void;
}

interface PaletteItem {
  id: string;
  group:
    | 'Modules'
    | 'Switch Role Preview'
    | 'Rooms & Labs'
    | 'Gate Passes'
    | 'Events'
    | 'Facility Tickets'
    | 'Library'
    | 'Canteen'
    | 'Placement'
    | 'Syllabus'
    | 'Directory';
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  action: () => void;
}

const ROLE_SWITCH_ACCOUNTS = [
  { label: 'Campus Admin Workspace', email: 'campusadmin001@gmail.com', role: 'Campus Admin' },
  { label: 'HOD (CSE) Workspace', email: 'hod001@gmail.com', role: 'Head of Department' },
  { label: 'Faculty Workspace', email: 'faculty001@gmail.com', role: 'Faculty' },
  { label: 'Student Workspace', email: 'student001@gmail.com', role: 'Student' },
  { label: 'Security Gate Desk', email: 'security001@gmail.com', role: 'Security' },
  { label: 'Maintenance Queue', email: 'maintainancestaff001@gmail.com', role: 'Maintenance' },
  { label: 'Event Coordinator Desk', email: 'eventcoordinator001@gmail.com', role: 'Event Coordinator' },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  userRole,
  navItems,
  classrooms,
  gatePasses,
  events,
  complaints,
  libraryBooks = [],
  canteenMenu = [],
  placementDrives = [],
  syllabusUnits = [],
  usersList,
  onNavigate,
  onSwitchRole,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];
    const allowedSet = new Set(navItems.map((n) => n.key));

    for (const nav of navItems) {
      list.push({
        id: `nav-${nav.key}`,
        group: 'Modules',
        title: nav.label,
        subtitle: `Open ${nav.label} workspace`,
        icon: Command,
        action: () => {
          onNavigate(nav.key);
          onClose();
        },
      });
    }

    if (userRole === 'super_admin' && onSwitchRole) {
      for (const acc of ROLE_SWITCH_ACCOUNTS) {
        list.push({
          id: `role-${acc.email}`,
          group: 'Switch Role Preview',
          title: acc.label,
          subtitle: `${acc.role} · ${acc.email}`,
          icon: UserCheck,
          action: () => {
            onSwitchRole(acc.email);
            onClose();
          },
        });
      }
    }

    if (allowedSet.has('classrooms')) {
      for (const room of classrooms.slice(0, 12)) {
        list.push({
          id: `room-${room.id}`,
          group: 'Rooms & Labs',
          title: `${room.room_code} · ${room.room_type}`,
          subtitle: `${room.building} (${room.capacity} seats) · ${room.status}`,
          icon: Building2,
          action: () => {
            onNavigate('classrooms');
            onClose();
          },
        });
      }
    }

    if (allowedSet.has('gate_passes')) {
      for (const gp of gatePasses.slice(0, 8)) {
        list.push({
          id: `gp-${gp.id}`,
          group: 'Gate Passes',
          title: `${gp.qr_token} · ${gp.student_name}`,
          subtitle: `${gp.pass_type} (${gp.departure_time}–${gp.expected_return}) · ${gp.status}`,
          icon: DoorOpen,
          action: () => {
            onNavigate('gate_passes');
            onClose();
          },
        });
      }
    }

    if (allowedSet.has('events')) {
      for (const ev of events.slice(0, 8)) {
        list.push({
          id: `ev-${ev.id}`,
          group: 'Events',
          title: ev.title,
          subtitle: `${ev.event_date} · ${ev.venue_room} · ${ev.status}`,
          icon: CalendarDays,
          action: () => {
            onNavigate('events');
            onClose();
          },
        });
      }
    }

    if (allowedSet.has('complaints')) {
      for (const comp of complaints.slice(0, 8)) {
        list.push({
          id: `comp-${comp.id}`,
          group: 'Facility Tickets',
          title: comp.title,
          subtitle: `${comp.location_room} · ${comp.priority} · ${comp.status}`,
          icon: Wrench,
          action: () => {
            onNavigate('complaints');
            onClose();
          },
        });
      }
    }

    if (allowedSet.has('library')) {
      for (const bk of libraryBooks.slice(0, 8)) {
        list.push({
          id: `book-${bk.id}`,
          group: 'Library',
          title: bk.title,
          subtitle: `${bk.author} · ${bk.shelf_location} · ${bk.available_copies}/${bk.total_copies} avail`,
          icon: BookOpen,
          action: () => {
            onNavigate('library');
            onClose();
          },
        });
      }
    }

    if (allowedSet.has('canteen')) {
      for (const dish of canteenMenu.slice(0, 8)) {
        list.push({
          id: `dish-${dish.id}`,
          group: 'Canteen',
          title: `${dish.name} (₹${dish.price})`,
          subtitle: `${dish.category} · ${dish.available ? 'Available' : 'Sold Out'}`,
          icon: UtensilsCrossed,
          action: () => {
            onNavigate('canteen');
            onClose();
          },
        });
      }
    }

    if (allowedSet.has('placement_prep')) {
      for (const drv of placementDrives.slice(0, 6)) {
        list.push({
          id: `drive-${drv.id}`,
          group: 'Placement',
          title: `${drv.company_name} · ${drv.role_title}`,
          subtitle: `${drv.ctc_lpa} · Min CGPA ${drv.min_cgpa} · ${drv.drive_date}`,
          icon: Briefcase,
          action: () => {
            onNavigate('placement_prep');
            onClose();
          },
        });
      }
    }

    if (allowedSet.has('syllabus')) {
      const seenSubjects = new Set<string>();
      for (const unit of syllabusUnits) {
        if (seenSubjects.has(unit.subject_code)) continue;
        seenSubjects.add(unit.subject_code);
        list.push({
          id: `syl-${unit.subject_code}`,
          group: 'Syllabus',
          title: `${unit.subject_code} · ${unit.subject_name}`,
          subtitle: `${unit.department} · ${unit.semester} · ${unit.faculty_name}`,
          icon: BookOpenCheck,
          action: () => {
            onNavigate('syllabus');
            onClose();
          },
        });
      }
    }

    if (allowedSet.has('users_depts')) {
      for (const u of usersList.slice(0, 10)) {
        list.push({
          id: `user-${u.id}`,
          group: 'Directory',
          title: `${u.name} (${u.roll_or_emp_id})`,
          subtitle: `${ROLE_LABELS[u.role]} · ${u.department} · ${u.email}`,
          icon: UserCheck,
          action: () => {
            onNavigate('users_depts');
            onClose();
          },
        });
      }
    }

    return list;
  }, [navItems, userRole, onSwitchRole, classrooms, gatePasses, events, complaints, libraryBooks, canteenMenu, placementDrives, syllabusUnits, usersList, onNavigate, onClose]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 12);
    return allItems
      .filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q) ||
          item.group.toLowerCase().includes(q)
      )
      .slice(0, 14);
  }, [allItems, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (filteredItems.length ? (prev + 1) % filteredItems.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        filteredItems.length ? (prev - 1 + filteredItems.length) % filteredItems.length : 0
      );
    } else if (e.key === 'Enter' && filteredItems[selectedIndex]) {
      e.preventDefault();
      filteredItems[selectedIndex].action();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-slate-950/50 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Quick command navigation"
    >
      <div
        className="w-full max-w-xl bg-white border border-slate-200 rounded-xl shadow-[0_16px_48px_rgba(15,23,42,0.18)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to module, room, gate pass, event, or user..."
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 bg-transparent focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            aria-label="Close quick jump"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100">
          {filteredItems.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500">
              No matching modules or campus records found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filteredItems.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={item.action}
                  className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected ? 'bg-[#F4F6FA]' : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-md border flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-[#1E3A8A] border-[#1E3A8A] text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-500'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">{item.title}</div>
                      <div className="text-[11px] text-slate-500 truncate">{item.subtitle}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-medium text-slate-400">{item.group}</span>
                    {isSelected && <ArrowRight className="w-3.5 h-3.5 text-[#1E3A8A]" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
          <span>Use Up/Down arrows and Enter to navigate</span>
          <span className="font-mono">Esc to close</span>
        </div>
      </div>
    </div>
  );
};
