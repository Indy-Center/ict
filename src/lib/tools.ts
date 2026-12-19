import { INDY_CENTER_APPS } from '@indy-center/centerline-svelte';
import { mdiMap, mdiRoutes, mdiVectorPolygon } from '@mdi/js';

/** One of the tools: an option on the landing page. */
export type Tool = {
	label: string;
	/** A page in this app, or another site's address. */
	href: string;
	/** A few words on what it is for. */
	description: string;
	/** An MDI path from `@mdi/js`. */
	icon: string;
};

/** Tools for one kind of member, under one heading on the landing page. */
export type ToolGroup = {
	label: string;
	tools: readonly Tool[];
};

// Charts is its own Indy Center app, so its address comes from Centerline.
const charts = INDY_CENTER_APPS.find((app) => app.label === 'Charts');

const controllerTools: readonly Tool[] = [
	{
		label: 'Airspace manager',
		// The vNAS airspace manager, which also has the restrictions.
		href: 'https://airspace.virtualnas.net/',
		description: 'Airspace and restrictions, on vNAS',
		icon: mdiVectorPolygon
	},
	{
		label: 'Charts',
		href: charts?.href ?? 'https://charts.flyindycenter.com',
		description: charts?.description ?? 'Airport charts for your session',
		icon: charts?.icon ?? mdiMap
	},
	{
		label: 'Routing',
		href: '/routing',
		description: 'Look up the route for a flight',
		icon: mdiRoutes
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
 * pilots come later. Not in Centerline's INDY_CENTER_APPS yet.
 */
export const APP = { label: 'Tools', href: '/' };
