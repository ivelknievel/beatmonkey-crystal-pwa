import { createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
import { WlShell } from './WlShell';
import { DigScreen } from './screens/DigScreen';
import { CatalogueScreen } from './screens/CatalogueScreen';
import { BagScreen } from './screens/BagScreen';
import { StudioScreen } from './screens/StudioScreen';
import { SetScreen } from './screens/SetScreen';
import { ListenScreen } from './screens/ListenScreen';
import { WlGoogleCallback } from './screens/WlGoogleCallback';

// Separate route tree for the WL dev slice. Each tab owns its own set-page route so
// a set opened in Catalogue stays on the Catalogue stack (HANDOFF §4 tab stacks).
const rootRoute = createRootRoute({
  component: WlShell,
  notFoundComponent: () => <div className="empty"><div className="big">wrong groove</div>This page does not exist.</div>,
});
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => { throw redirect({ to: '/dig', replace: true } as never); },
});
const digRoute = createRoute({ getParentRoute: () => rootRoute, path: '/dig', component: DigScreen });
const catalogueRoute = createRoute({ getParentRoute: () => rootRoute, path: '/catalogue', component: CatalogueScreen });
const bagRoute = createRoute({ getParentRoute: () => rootRoute, path: '/bag', component: BagScreen });
const studioRoute = createRoute({ getParentRoute: () => rootRoute, path: '/studio', component: StudioScreen });
const digSetRoute = createRoute({ getParentRoute: () => rootRoute, path: '/dig/set/$id', component: SetScreen });
const catalogueSetRoute = createRoute({ getParentRoute: () => rootRoute, path: '/catalogue/set/$id', component: SetScreen });
const bagSetRoute = createRoute({ getParentRoute: () => rootRoute, path: '/bag/set/$id', component: SetScreen });

const listenRoute = createRoute({ getParentRoute: () => rootRoute, path: '/set/$id', component: ListenScreen });

const googleCallbackRoute = createRoute({ getParentRoute: () => rootRoute, path: '/auth/callback', component: WlGoogleCallback });

const routeTree = rootRoute.addChildren([
  indexRoute, googleCallbackRoute, listenRoute, digRoute, catalogueRoute, bagRoute, studioRoute, digSetRoute, catalogueSetRoute, bagSetRoute,
]);

export function createWlRouter() {
  return createRouter({ routeTree, basepath: import.meta.env.BASE_URL || '/wl-dev/' });
}
