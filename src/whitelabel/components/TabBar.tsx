import { useWlUiStore, WL_TABS, tabForPath, type WlTab } from '../state/wlUiStore';
import { useWlNavigate, useWlPathname } from '../state/nav';
import { IconBag, IconDig, IconList, IconStudio } from './icons';

const ICONS: Record<WlTab, typeof IconDig> = { dig: IconDig, catalogue: IconList, bag: IconBag, studio: IconStudio };

/** HANDOFF §4: dark 64 px tab bar, pink 3 px indicator; re-tap active tab = back to its root. */
export function TabBar({ onReselect }: { onReselect: () => void }) {
  const go = useWlNavigate();
  const active = tabForPath(useWlPathname());
  const lastPathByTab = useWlUiStore(s => s.lastPathByTab);

  return (
    <nav className="tabbar" aria-label="Main">
      {WL_TABS.map(tab => {
        const Icon = ICONS[tab.id];
        const on = tab.id === active;
        return (
          <button key={tab.id} type="button" className={on ? 'on' : ''} aria-current={on ? 'page' : undefined}
            onClick={() => {
              if (on) { go(tab.root); onReselect(); return; }
              go(lastPathByTab[tab.id] || tab.root);
            }}>
            <Icon />
            <span>{tab.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
