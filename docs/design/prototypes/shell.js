// Prototype shell: sidebar (desktop), icon rail (tablet), top bar, demo banner
// and phone tab bar. Static prototypes only — the app builds these as React
// components from docs/design/03-components.md §25.
/* global lucide */
(function () {
  const NAV = [
    { id: 'overview', label: 'Přehled', icon: 'layout-dashboard' },
    { id: 'inbox', label: 'Výjimky', icon: 'inbox', count: '247', strong: true },
    { id: 'statements', label: 'Výpisy', icon: 'file-spreadsheet' },
    { id: 'book', label: 'Kmen', icon: 'book-open' },
    { id: 'clients', label: 'Klienti', icon: 'users' },
    { id: 'deadlines', label: 'Termíny', icon: 'calendar-clock', count: '3' },
    { id: 'periods', label: 'Období a výplaty', icon: 'wallet' },
  ];
  const TABS_MANAGER = ['inbox', 'book', 'deadlines', 'periods'];
  const TABS_ADVISOR = ['overview', 'deadlines', 'periods', 'book'];

  const ic = (name, size = 16, cls = '') =>
    `<i data-lucide="${name}" width="${size}" height="${size}" class="shrink-0 ${cls}" aria-hidden="true"></i>`;

  function navItem(item, active) {
    const on = item.id === active;
    return `<a href="#" class="relative flex h-8 items-center gap-2.5 rounded-md px-2 text-base ${
      on ? 'bg-selected font-medium text-accent-text' : 'text-fg-muted hover:bg-hover hover:text-fg'
    }" ${on ? 'aria-current="page"' : ''}>
      ${on ? '<span class="absolute inset-y-1.5 -left-2 w-0.5 rounded-full bg-accent"></span>' : ''}
      ${ic(item.icon, 20)}<span class="truncate">${item.label}</span>
      ${
        item.count
          ? `<span class="ml-auto rounded-full bg-fill px-1.5 text-xs tabular ${item.strong ? 'text-fg' : 'text-fg-muted'}">${item.count}</span>`
          : ''
      }
    </a>`;
  }

  // Advisors see their own book: no statements screen, payouts instead of periods.
  function navFor(role) {
    if (role !== 'advisor') return NAV;
    return NAV.filter((n) => n.id !== 'statements').map((n) =>
      n.id === 'inbox' ? { ...n, count: '4' } : n.id === 'periods' ? { ...n, label: 'Výplaty' } : n,
    );
  }

  function sidebar(active, person, role) {
    return `<aside class="hidden w-sidebar shrink-0 flex-col border-r border-line bg-sunken xl:flex" aria-label="Hlavní navigace">
      <button class="flex h-12 items-center gap-2 border-b border-line px-4 text-left hover:bg-hover">
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm font-medium text-fg">Javor &amp; Partneři s.r.o.</span>
          <span class="block truncate text-xs text-info-text">Sdílená ukázka</span>
        </span>
        ${ic('chevrons-up-down', 16, 'text-fg-subtle')}
      </button>
      <nav class="flex flex-col gap-0.5 px-4 py-3">${navFor(role).map((n) => navItem(n, active)).join('')}</nav>
      <div class="mx-4 border-t border-line"></div>
      <nav class="flex flex-col gap-0.5 px-4 py-3">${navItem({ id: 'settings', label: 'Nastavení', icon: 'settings-2' }, active)}</nav>
      <div class="mt-auto flex flex-col gap-0.5 border-t border-line px-4 py-3">
        <button class="flex h-8 items-center gap-2.5 rounded-md px-2 text-base text-fg-muted hover:bg-hover hover:text-fg">
          ${ic('search', 20)}<span>Hledat a příkazy</span>
          <kbd class="ml-auto rounded-sm border border-line bg-canvas px-1 font-mono text-xs text-fg-subtle">⌘K</kbd>
        </button>
        <button class="flex h-10 items-center gap-2.5 rounded-md px-2 text-left hover:bg-hover">
          <span class="grid size-6 shrink-0 place-items-center rounded-full bg-fill text-xs font-medium text-fg-muted">${person.initials}</span>
          <span class="min-w-0 flex-1"><span class="block truncate text-sm font-medium text-fg">${person.name}</span><span class="block truncate text-xs text-fg-subtle">${person.role}</span></span>
        </button>
      </div>
    </aside>`;
  }

  function rail(active) {
    return `<aside class="hidden w-14 shrink-0 flex-col items-center gap-1 border-r border-line bg-sunken py-2 md:flex xl:hidden" aria-label="Hlavní navigace">
      <span class="mb-2 grid size-8 place-items-center rounded-sm bg-fill text-xs font-semibold">JP</span>
      ${NAV.map(
        (n) =>
          `<a href="#" title="${n.label}" class="grid size-10 place-items-center rounded-md ${
            n.id === active ? 'bg-selected text-accent-text' : 'text-fg-muted hover:bg-hover'
          }">${ic(n.icon, 20)}</a>`,
      ).join('')}
    </aside>`;
  }

  function tabbar(active, role) {
    const ids = role === 'advisor' ? TABS_ADVISOR : TABS_MANAGER;
    const items = ids.map((id) => navFor(role).find((n) => n.id === id));
    const cell = (n) => {
      const on = n.id === active;
      return `<a href="#" class="relative flex flex-col items-center justify-center gap-0.5 text-xs ${
        on ? 'text-accent-text font-medium' : 'text-fg-muted'
      }" ${on ? 'aria-current="page"' : ''}>${ic(n.icon, 20)}<span>${n.id === 'periods' ? 'Výplaty' : n.label}</span>
        ${n.count ? `<span class="absolute top-1 left-1/2 ml-2.5 rounded-full bg-fill px-1 text-xs tabular text-fg ring-2 ring-raised">${n.count}</span>` : ''}</a>`;
    };
    return `<nav class="fixed inset-x-0 bottom-0 z-(--k-z-nav) grid h-14 grid-cols-5 border-t border-line bg-raised md:hidden" aria-label="Hlavní navigace">
      ${items.map(cell).join('')}
      <a href="#" class="flex flex-col items-center justify-center gap-0.5 text-xs text-fg-muted">${ic('menu', 20)}<span>Více</span></a>
    </nav>`;
  }

  function topbar(opts) {
    return `<header class="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-canvas px-4 md:px-5 xl:px-6">
      <h1 class="truncate text-lg font-semibold text-fg">${opts.title}</h1>
      ${opts.context ? `<button class="flex h-7 items-center gap-1 rounded-md px-2 text-sm text-fg-muted hover:bg-hover">${opts.context}${ic('chevron-down', 16)}</button>` : ''}
      <div class="ml-auto flex items-center gap-2">${opts.actions || ''}
        <button class="grid size-10 place-items-center rounded-md text-fg-muted hover:bg-hover xl:hidden" aria-label="Hledat">${ic('search', 20)}</button>
      </div>
    </header>`;
  }

  const banner = `<div class="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-info-subtle px-4 text-sm text-fg-muted md:px-5 xl:px-6">
      ${ic('circle-help', 16, 'text-info-text')}<span class="truncate">Sdílená ukázka — data se každou noc obnoví.</span>
      <a href="#" class="hidden shrink-0 font-medium text-accent-text underline-offset-2 hover:underline md:inline">Vlastní ukázka na 7 dní</a>
      <button class="ml-auto grid size-7 shrink-0 place-items-center rounded-md hover:bg-hover" aria-label="Skrýt">${ic('x', 16)}</button>
    </div>`;

  window.Kmen = {
    ic,
    shell(opts) {
      const person = opts.person || { initials: 'PD', name: 'Petra Dvořáková', role: 'Vlastník · manažerka' };
      document.body.innerHTML = `<div class="flex h-dvh overflow-hidden">
        ${sidebar(opts.active, person, opts.role)}${rail(opts.active)}
        <div class="flex min-w-0 flex-1 flex-col">
          ${topbar(opts)}${opts.banner === false ? '' : banner}
          <main id="main" class="relative min-h-0 flex-1 ${opts.mainClass || 'overflow-auto'}">${opts.content}</main>
        </div>
      </div>${tabbar(opts.active, opts.role)}`;
      Kmen.icons();
    },
    // Lucide draws at a 24-unit viewBox; keep strokes 1.5 px on screen at every
    // size (React: strokeWidth={1.5} + nonScalingStroke).
    icons() {
      lucide.createIcons({ attrs: { 'stroke-width': 1.5 } });
      document.querySelectorAll('svg.lucide').forEach((svg) => {
        const size = Number(svg.getAttribute('width')) || 24;
        svg.setAttribute('stroke-width', String((1.5 * 24) / size));
      });
    },
    money(minor, opts = {}) {
      const s = new Intl.NumberFormat('cs-CZ', {
        style: 'currency',
        currency: 'CZK',
        minimumFractionDigits: opts.whole ? 0 : 2,
        maximumFractionDigits: opts.whole ? 0 : 2,
        signDisplay: opts.sign ? 'exceptZero' : 'auto',
      }).format(minor / 100);
      return s.replace('-', '−');
    },
    num(n, d = 0) {
      return new Intl.NumberFormat('cs-CZ', { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
    },
  };
})();
