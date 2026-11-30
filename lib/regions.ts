/**
 * Named areas for the company web and Discover. A company is in an area when
 * any of its locations is: Bay Area and Boston by city, California by state.
 */

export const BAY_AREA_CITIES = [
  'San Francisco', 'Oakland', 'Berkeley', 'Emeryville', 'Alameda', 'San Jose', 'Santa Clara',
  'Sunnyvale', 'Mountain View', 'Palo Alto', 'Menlo Park', 'Redwood City', 'San Mateo',
  'Burlingame', 'South San Francisco', 'San Carlos', 'Foster City', 'Cupertino', 'Milpitas',
  'Fremont', 'Hayward', 'Pleasanton', 'Livermore', 'Walnut Creek', 'San Bruno', 'Los Gatos',
  'Campbell', 'Brisbane', 'Belmont', 'Newark', 'Richmond', 'San Rafael', 'Novato', 'Sausalito',
];

export const BOSTON_CITIES = [
  'Boston', 'Cambridge', 'Somerville', 'Waltham', 'Burlington', 'Lexington', 'Woburn',
  'Watertown', 'Newton', 'Needham', 'Bedford', 'Billerica', 'Brookline', 'Medford', 'Quincy',
  'Framingham', 'Marlborough', 'Andover', 'Wilmington', 'Lowell', 'Chelmsford', 'Wellesley',
  'Natick', 'Beverly', 'Danvers', 'Peabody', 'Canton', 'Norwood', 'Westborough', 'Maynard',
];

// Hard-tech hubs beyond the two big ones: aerospace, space, robotics, energy.
export const DENVER_CITIES = [
  'Denver', 'Boulder', 'Golden', 'Louisville', 'Broomfield', 'Westminster', 'Aurora', 'Englewood',
  'Lakewood', 'Littleton', 'Centennial', 'Longmont', 'Arvada', 'Lafayette', 'Superior', 'Colorado Springs',
];
export const LA_CITIES = [
  'Los Angeles', 'El Segundo', 'Hawthorne', 'Torrance', 'Long Beach', 'Culver City', 'Santa Monica',
  'Irvine', 'Costa Mesa', 'Gardena', 'Carson', 'Pasadena', 'Burbank', 'Van Nuys', 'Chatsworth', 'Mojave',
];
export const SEATTLE_CITIES = ['Seattle', 'Redmond', 'Bellevue', 'Kirkland', 'Kent', 'Everett', 'Bothell', 'Renton', 'Tukwila'];
export const AUSTIN_CITIES = ['Austin', 'Round Rock', 'Cedar Park', 'Georgetown', 'Pflugerville', 'San Marcos'];
export const PITTSBURGH_CITIES = ['Pittsburgh', 'Cranberry Township', 'Wexford', 'Canonsburg'];
export const HUNTSVILLE_CITIES = ['Huntsville', 'Madison', 'Decatur'];

export const AREAS = {
  bay: { label: 'Bay Area', state: 'CA', cities: BAY_AREA_CITIES },
  california: { label: 'California', state: 'CA', cities: null },
  boston: { label: 'Boston area', state: 'MA', cities: BOSTON_CITIES },
  denver: { label: 'Denver / Boulder', state: 'CO', cities: DENVER_CITIES },
  la: { label: 'LA aerospace', state: 'CA', cities: LA_CITIES },
  seattle: { label: 'Seattle', state: 'WA', cities: SEATTLE_CITIES },
  austin: { label: 'Austin', state: 'TX', cities: AUSTIN_CITIES },
  pittsburgh: { label: 'Pittsburgh', state: 'PA', cities: PITTSBURGH_CITIES },
  huntsville: { label: 'Huntsville', state: 'AL', cities: HUNTSVILLE_CITIES },
} as const;
export type Area = keyof typeof AREAS;

export const STATE_NAMES: Record<string, string> = {
  CA: 'California', MA: 'Massachusetts', CO: 'Colorado', WA: 'Washington', TX: 'Texas',
  PA: 'Pennsylvania', AL: 'Alabama',
};

/** The region values a location in this area might carry: code or full name. */
export const regionValues = (area: Area) => [AREAS[area].state, STATE_NAMES[AREAS[area].state]];

export function inArea(area: Area, loc: { city?: string | null; region?: string | null }) {
  const a = AREAS[area];
  const region = (loc.region ?? '').trim();
  const stateOk = region === a.state || region === STATE_NAMES[a.state];
  if (!a.cities) return stateOk;
  const city = (loc.city ?? '').trim().toLowerCase();
  return stateOk && a.cities.some((c) => c.toLowerCase() === city);
}
