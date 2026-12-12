import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  UserCheck,
  Truck,
  Fuel,
  Wrench,
  Clock,
  Layers,
  CheckSquare,
  FileText,
  FolderArchive,
  AlertOctagon,
  ShieldAlert,
  CreditCard,
  Bell,
  BarChart3,
  History,
  Settings,
  Car,
  X,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Banknote,
  Wallet,
  KeyRound,
  Smartphone,
  FileSpreadsheet,
  Trash2,
  Database,
  CalendarOff,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { UserRole } from '../../types';

import { BrandLogo } from './BrandLogo';

export type ActiveTab =
  | 'dashboard'
  | 'users'
  | 'drivers'
  | 'freelancers'
  | 'freelancer_entitlements'
  | 'vehicles'
  | 'fuel'
  | 'maintenance'
  | 'attendance'
  | 'driver_performance'
  | 'leaves'
  | 'platforms'
  | 'cash_settlement'
  | 'payroll'
  | 'platform_invoices'
  | 'tasks'
  | 'reports'
  | 'documents'
  | 'accidents'
  | 'violations'
  | 'expenses'
  | 'notifications'
  | 'analytics'
  | 'recycle_bin'
  | 'backups'
  | 'auditLogs'
  | 'settings'
  | 'letters';

interface SidebarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  isOpen: boolean;
  onClose: () => void;
}

interface NavItem {
  id: ActiveTab;
  labelKey: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
  badge?: number;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  isOpen,
  onClose,
}) => {
  const { currentUser } = useAuth();
  const { t, tx, direction } = useLanguage();

  const navItems: NavItem[] = [
    {
      id: 'dashboard',
      labelKey: 'dashboard',
      icon: LayoutDashboard,
      roles: ['admin', 'general_manager', 'operations_manager', 'supervisor'],
    },
    // Admin Exclusive Modules (System, Users, RBAC, Settings, Security Audit, Recycle Bin & Backups)
    {
      id: 'users',
      labelKey: 'users',
      icon: Users,
      roles: ['admin'],
    },
    {
      id: 'settings',
      labelKey: 'settings',
      icon: Settings,
      roles: ['admin'],
    },
    {
      id: 'auditLogs',
      labelKey: 'auditLogs',
      icon: History,
      roles: ['admin'],
    },
    {
      id: 'backups',
      labelKey: 'systemBackups',
      icon: Database,
      roles: ['admin'],
    },
    {
      id: 'recycle_bin',
      labelKey: 'recycleBin',
      icon: Trash2,
      roles: ['admin'],
    },
    // Executive & Operations Modules (General Manager, Ops, Supervisor)
    {
      id: 'drivers',
      labelKey: 'drivers',
      icon: UserCheck,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'freelancers',
      labelKey: 'freelancers',
      icon: KeyRound,
      roles: ['general_manager', 'operations_manager', 'supervisor', 'freelancer_manager'],
    },
    {
      id: 'freelancer_entitlements',
      labelKey: 'freelancerEntitlements',
      icon: Wallet,
      roles: ['general_manager', 'operations_manager', 'supervisor', 'freelancer_manager'],
    },
    {
      id: 'vehicles',
      labelKey: 'vehicles',
      icon: Truck,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'fuel',
      labelKey: 'fuel',
      icon: Fuel,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'maintenance',
      labelKey: 'maintenance',
      icon: Wrench,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'attendance',
      labelKey: 'attendance',
      icon: Clock,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'driver_performance',
      labelKey: 'driverPerformance',
      icon: BarChart3,
      roles: ['admin', 'general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'leaves',
      labelKey: 'leaves',
      icon: CalendarOff,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'tasks',
      labelKey: 'tasks',
      icon: CheckSquare,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'platforms',
      labelKey: 'platforms',
      icon: Layers,
      roles: ['general_manager', 'operations_manager'],
    },
    {
      id: 'cash_settlement',
      labelKey: 'cashSettlement',
      icon: Banknote,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'payroll',
      labelKey: 'driverPayroll',
      icon: Wallet,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'platform_invoices',
      labelKey: 'platformInvoices',
      icon: FileSpreadsheet,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'reports',
      labelKey: 'reports',
      icon: FileText,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'documents',
      labelKey: 'documents',
      icon: FolderArchive,
      roles: ['admin', 'general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'letters',
      labelKey: 'officialLetters',
      icon: FileText,
      roles: ['admin', 'executive', 'general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'accidents',
      labelKey: 'accidents',
      icon: AlertOctagon,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'violations',
      labelKey: 'violations',
      icon: ShieldAlert,
      roles: ['general_manager', 'operations_manager', 'supervisor'],
    },
    {
      id: 'expenses',
      labelKey: 'expenses',
      icon: CreditCard,
      roles: ['general_manager', 'operations_manager'],
    },
    {
      id: 'analytics',
      labelKey: 'analytics',
      icon: BarChart3,
      roles: ['general_manager', 'operations_manager'],
    },
    {
      id: 'notifications',
      labelKey: 'notifications',
      icon: Bell,
      roles: ['admin', 'general_manager', 'operations_manager', 'supervisor'],
    },
  ];

  const visibleItems = navItems.filter((item) => {
    if (!currentUser) return false;
    return item.roles.includes(currentUser.role) ||
      (['executive', 'stakeholder'].includes(currentUser.role) && item.roles.includes('general_manager'));
  });
  const visibleById = useMemo(() => new Map(visibleItems.map((item) => [item.id, item])), [visibleItems]);
  const navGroups: Array<{ id: string; labelAr: string; labelEn: string; ids: ActiveTab[] }> = [
    { id: 'people', labelAr: 'السائقون والفريلانسر', labelEn: 'Drivers & Freelancers', ids: ['drivers', 'freelancers', 'freelancer_entitlements'] },
    { id: 'fleet', labelAr: 'الأسطول والتشغيل', labelEn: 'Fleet & Operations', ids: ['vehicles', 'fuel', 'maintenance', 'attendance', 'driver_performance', 'leaves'] },
    { id: 'operations', labelAr: 'المهام والمنصات والمالية', labelEn: 'Tasks, Platforms & Finance', ids: ['tasks', 'platforms', 'cash_settlement', 'payroll', 'platform_invoices'] },
    { id: 'reports', labelAr: 'التقارير والمستندات والمتابعة', labelEn: 'Reports, Documents & Follow-up', ids: ['reports', 'documents', 'letters', 'accidents', 'violations', 'expenses', 'analytics'] },
    { id: 'notifications', labelAr: 'المتابعة والتنبيهات', labelEn: 'Follow-up & Alerts', ids: ['notifications'] },
    { id: 'admin', labelAr: 'الإدارة والنظام', labelEn: 'Administration & System', ids: ['users', 'settings', 'auditLogs', 'backups', 'recycle_bin'] },
  ];
  const [openSections, setOpenSections] = useState<Set<string>>(new Set(['people', 'fleet', 'operations', 'reports', 'notifications']));

  useEffect(() => {
    const activeGroup = navGroups.find((group) => group.ids.includes(activeTab));
    if (activeGroup) {
      setOpenSections((current) => {
        if (current.has(activeGroup.id)) return current;
        const next = new Set(current);
        next.add(activeGroup.id);
        return next;
      });
    }
  }, [activeTab]);

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-xs lg:hidden"
        />
      )}

      {/* Main Sidebar */}
      <aside
        className={`fixed top-0 bottom-0 start-0 z-40 w-64 bg-slate-900 text-slate-300 flex flex-col border-e border-slate-800 transition-transform duration-200 ease-in-out lg:translate-x-0 ${
          isOpen
            ? 'translate-x-0'
            : direction === 'rtl'
            ? 'translate-x-full'
            : '-translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="h-16 px-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/40">
          <BrandLogo size="sm" variant="full" isDark={true} />
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg lg:hidden cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {visibleById.get('dashboard') && (() => {
            const item = visibleById.get('dashboard')!;
            const Icon = item.icon;
            const isActive = activeTab === 'dashboard';
            return (
              <button
                key="dashboard"
                onClick={() => { setActiveTab('dashboard'); onClose(); }}
                className={`mb-3 w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  isActive
                    ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-950/30'
                    : 'bg-slate-800/70 text-slate-100 hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{t(item.labelKey)}</span>
              </button>
            );
          })()}

          {navGroups.map((group) => {
            const groupItems = group.ids.map((id) => visibleById.get(id)).filter((item): item is NavItem => !!item);
            if (!groupItems.length) return null;
            const isOpen = openSections.has(group.id);
            const hasActive = groupItems.some((item) => item.id === activeTab);
            return (
              <section key={group.id} className="mb-2 overflow-hidden rounded-xl border border-slate-800/80 bg-slate-950/20">
                <button
                  type="button"
                  onClick={() => setOpenSections((current) => {
                    const next = new Set(current);
                    if (next.has(group.id)) next.delete(group.id);
                    else next.add(group.id);
                    return next;
                  })}
                  className={`flex w-full items-center justify-between px-3 py-2.5 text-[10px] font-black uppercase tracking-wider transition-colors ${
                    hasActive ? 'bg-slate-800/70 text-emerald-300' : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
                  }`}
                >
                  <span>{tx(group.labelAr, group.labelEn)}</span>
                  <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </button>
                {isOpen && (
                  <div className="space-y-0.5 px-2 pb-2 pt-1">
                    {groupItems.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          onClick={() => { setActiveTab(item.id); onClose(); }}
                          className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                            isActive
                              ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-950/30'
                              : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
                          }`}
                        >
                          <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
                          <span className="truncate">{t(item.labelKey)}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </nav>

        {/* Footer info */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/20 text-center">
          <p className="text-[10px] text-slate-500 font-medium font-sans">DURRAT AL-SAFEER v2.4 • KSA</p>
        </div>
      </aside>
    </>
  );
};
