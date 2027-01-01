import { INDY_CENTER_APPS, INDY_CENTER_FOOTER } from '@indy-center/centerline-svelte';
import {
	mdiBookOpenVariant,
	mdiCardTextOutline,
	mdiMap,
	mdiMessageArrowRightOutline,
	mdiRoutes,
	mdiVectorPolygon
} from '@mdi/js';

/** One of the tools: an option on the landing page. */
export type Tool = {
	label: string;
	/** A page in this app, or another site's address. */
	href: string;
	/** A few words on what it is for. */
	description: string;
	/** An MDI path from `@mdi/js`. */
	icon: string;
	/**
	 * Opens in a new tab. Only for sites outside Indy Center: links between our
	 * own apps stay in the same tab.
	 */
	newTab?: boolean;
};

/** Tools for one kind of member, under one heading on the landing page. */
export type ToolGroup = {
	label: string;
	tools: readonly Tool[];
};

/**
 * Where Charts is, without a trailing slash. An Indy Center app of its own,
 * listed here as one of the tools and not in Centerline's Apps menu.
 */
export const CHARTS_URL = 'https://charts.flyindycenter.com';

/** The vNAS airspace manager, open at Indy Center. It also has the restrictions. */
export const AIRSPACE_URL = 'https://airspace.virtualnas.net/ZID';

// "Library" here is the wiki, which calls itself Indy Library: the controller
// documents, not the Library app's courses. Its address comes from Centerline's
// footer links.
const wiki = INDY_CENTER_FOOTER.flatMap((column) => column.links).find(
	(link) => link.label === 'Wiki'
);

// In two rows of three, most used first: the top row is what a controller has
// open all session.
const controllerTools: readonly Tool[] = [
	{
		label: 'vStrips',
		href: 'https://strips.virtualnas.net/',
		description: 'Flight strips, on vNAS',
		icon: mdiCardTextOutline,
		newTab: true
	},
	{
		label: 'vTDLS',
		href: 'https://tdls.virtualnas.net/',
		description: 'Pre-departure clearances, on vNAS',
		icon: mdiMessageArrowRightOutline,
		newTab: true
	},
	{
		label: 'Routing',
		href: '/routing',
		description: 'Departures that need a reroute',
		icon: mdiRoutes
	},
	{
		label: 'Charts',
		href: CHARTS_URL,
		description: 'Airport charts for your session',
		icon: mdiMap
	},
	{
		label: 'Airspace manager',
		href: AIRSPACE_URL,
		description: 'Airspace and restrictions, on vNAS',
		icon: mdiVectorPolygon,
		newTab: true
	},
	{
		label: 'Library',
		href: wiki?.href ?? 'https://wiki.flyindycenter.com',
		description: 'Resources and documentation',
		icon: mdiBookOpenVariant
	}
];

/**
 * The tools by who they are for. Only controllers today; a pilot group is
 * added here, with no change to the pages that list them.
 */
export const TOOL_GROUPS: readonly ToolGroup[] = [{ label: 'Controller', tools: controllerTools }];

/** Every tool, in the order the landing page lists them. */
export const TOOLS: readonly Tool[] = TOOL_GROUPS.flatMap((group) => group.tools);

/**
 * The app, as the header shows it. "Tools", not "Controller tools": tools for
 * pilots come later. Centerline's entry, so the Apps menu marks it as the
 * current app.
 */
export const APP = INDY_CENTER_APPS.find((app) => app.label === 'Tools') ?? {
	label: 'Tools',
	href: 'https://tools.flyindycenter.com'
};
