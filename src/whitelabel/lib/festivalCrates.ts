type FestivalSet = { title: string; festival?: string; festivalName: string | null };

const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Alias only festival brands, not cities, venues or related but separately branded events.
const FAMILIES = [
  { label: 'EDC', logoName: 'EDC Las Vegas', match: /(?:^| )(?:edc|edclv|edcmx|electric daisy carnival)(?: |$)/ },
  { label: 'Tomorrowland', logoName: 'Tomorrowland', match: /(?:^| )tomorrowland(?: |$)/ },
  { label: 'Ultra Music Festival', logoName: 'Ultra Music Festival', match: /(?:^| )(?:ultra (?:music festival|miami|europe|japan|korea|taiwan|australia|south africa|brasil|brazil|singapore|croatia|abu dhabi|hong kong)|umf)(?: |$)/ },
  { label: 'Awakenings', logoName: 'Awakenings', match: /(?:^| )awakenings(?: |$)/ },
  { label: 'Time Warp', logoName: 'Time Warp', match: /(?:^| )time ?warp(?: |$)/ },
  { label: 'Dekmantel', logoName: 'Dekmantel', match: /(?:^| )dekmantel(?: |$)/ },
  { label: 'DGTL', logoName: 'DGTL', match: /(?:^| )dgtl(?: |$)/ },
  { label: 'Loveland', logoName: 'Loveland', match: /(?:^| )loveland(?: |$)/ },
  { label: 'Creamfields', logoName: 'Creamfields', match: /(?:^| )creamfields(?: |$)/ },
  { label: 'Kappa FuturFestival', logoName: 'Kappa FuturFestival', match: /(?:^| )kappa futur ?festival(?: |$)/ },
  { label: 'Coachella', logoName: 'Coachella', match: /(?:^| )coachella(?: |$)/ },
  { label: 'Electric Forest', logoName: 'Electric Forest', match: /(?:^| )electric forest(?: |$)/ },
  { label: 'Burning Man', logoName: 'Burning Man', match: /(?:^| )burning man(?: |$)/ },
  { label: 'Sónar', logoName: 'Sónar', match: /(?:^| )sonar(?: |$)/ },
  { label: 'Mysteryland', logoName: 'Mysteryland', match: /(?:^| )mysteryland(?: |$)/ },
  { label: 'Parookaville', logoName: 'Parookaville', match: /(?:^| )parookaville(?: |$)/ },
  { label: 'Dreamstate', logoName: 'Dreamstate', match: /(?:^| )dreamstate(?: |$)/ },
  { label: 'Defqon.1', logoName: 'Defqon.1', match: /(?:^| )defqon ?1(?: |$)/ },
  { label: 'elrow', logoName: 'Elrow', match: /(?:^| )elrow(?: |$)/ },
  { label: 'Sunburn Festival', logoName: 'Sunburn Festival', match: /(?:^| )sunburn (?:festival|goa|mumbai)(?: |$)/ },
  { label: 'Movement', logoName: 'Movement', match: /(?:^| )movement (?:detroit|festival|electronic music festival)(?: |$)/ },
  { label: 'LIEF Festival', logoName: 'LIEF Festival', match: /(?:^| )lief festival(?: |$)/ },
  { label: 'Lollapalooza', logoName: 'Lollapalooza', match: /(?:^| )lollapalooza(?: |$)/ },
  { label: 'Bonnaroo', logoName: 'Bonnaroo', match: /(?:^| )bonnaroo(?: |$)/ },
  { label: 'We Belong Here', logoName: 'We Belong Here', match: /(?:^| )we belong here(?: |$)/ },
  { label: 'Day Trip', logoName: 'Day Trip', match: /(?:^day ?trip (?:festival|los angeles|202[0-9])(?: |$)|(?:^| )(?:at |live )day ?trip (?:festival|los angeles|202[0-9])(?: |$))/ },
  { label: 'North Sea Jazz Festival', logoName: 'North Sea Jazz Festival', match: /(?:^| )north sea jazz fest(?:ival)?(?: |$)/ },
  { label: 'DnB Allstars 360°', logoName: 'DnB Allstars 360', match: /(?:^| )dnb allstars 360(?: |$)/ },
  { label: 'Group Therapy 700', logoName: 'Group Therapy 700', match: /(?:^| )(?:abgt ?700|group therapy 700)(?: |$)/ },
  { label: 'VSNZ Winter Arc', logoName: 'VSNZ Winter Arc', match: /(?:^| )vsnz winter arc(?: |$)/ },
] as const;

// Specific recurring venues in the catalogue. Never infer a venue from a city,
// event promoter or stage name, and keep aliases scoped to the named place.
const VENUES = [
  { label: 'The Concourse Project', match: /(?:^| )the concourse project(?: |$)/ },
  { label: 'Brooklyn Storehouse', match: /(?:^| )brooklyn storehouse(?: |$)/ },
  { label: 'Hï Ibiza', match: /(?:^| )hi ?ibiza(?: |$)/ },
  { label: 'Gallagher Square', match: /(?:^| )gallagher square(?: |$)/ },
] as const;

export interface FestivalCrate<T> {
  key: string;
  label: string;
  logoName: string;
  kind: 'festival' | 'venue';
  sets: T[];
}

function classify(set: FestivalSet) {
  const title = fold(set.title);
  const event = set.festival?.trim() || '';
  const eventKey = fold(event);
  const metadata = eventKey === 'festival live' ? '' : eventKey;
  const detected = fold(set.festivalName || '');
  const family = FAMILIES.find(f => f.match.test(metadata))
    ?? FAMILIES.find(f => f.match.test(title))
    ?? FAMILIES.find(f => f.match.test(detected));
  if (family) return family;
  if (metadata === 'ultra' || (detected === 'ultra' && /(?:^|[@/|–—-]\s*)ultra(?:\s+20\d{2})?\s*$/i.test(set.title))) {
    return FAMILIES[2];
  }
  // Recent-set adapters may put a parent album ID in `festival`.
  // Do not turn arbitrary metadata into a crate unless discovery already recognized its name.
  const label = (set.festivalName || '').trim();
  return label && detected !== 'ultra' ? { label, logoName: label } : null;
}

export function groupFestivalCrates<T extends FestivalSet & { id: string }>(sets: readonly T[]) {
  const crates = new Map<string, FestivalCrate<T>>();
  const unsorted: T[] = [];
  const seen = new Set<string>();
  const venueMatches = new Map<string, FestivalCrate<T>>();
  for (const set of sets) {
    if (seen.has(set.id)) continue;
    seen.add(set.id);
    const venue = VENUES.find(v => v.match.test(fold(set.title)));
    if (venue) {
      const key = 'venue:' + fold(venue.label).replaceAll(' ', '-');
      const crate = venueMatches.get(key);
      if (crate) crate.sets.push(set);
      else venueMatches.set(key, { key, kind: 'venue', label: venue.label, logoName: '', sets: [set] });
    }
    const brand = classify(set);
    const slug = brand ? fold(brand.label).replaceAll(' ', '-') : '';
    if (!brand || !slug) { unsorted.push(set); continue; }
    const key = `festival:${slug}`;
    const crate = crates.get(key);
    if (crate) crate.sets.push(set);
    else crates.set(key, { key, kind: 'festival', label: brand.label, logoName: brand.logoName, sets: [set] });
  }
  const order = (a: FestivalCrate<T>, b: FestivalCrate<T>) =>
    b.sets.length - a.sets.length || a.label.localeCompare(b.label);
  const venues = [...venueMatches.values()].filter(crate => crate.sets.length > 1).sort(order);
  const groupedAtVenue = new Set(venues.flatMap(crate => crate.sets.map(set => set.id)));
  return {
    crates: [...[...crates.values()].sort(order), ...venues],
    unsorted: unsorted.filter(set => !groupedAtVenue.has(set.id)),
  };
}
