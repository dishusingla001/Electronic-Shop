import { Router } from 'express'
import { authRouter } from './auth/routes.js'
import { accountsRouter } from './accounts/routes.js'
import { catalogRouter } from './catalog/routes.js'
import { catalogEditorRouter } from './catalog/editor.js'
import { inventoryRouter } from './inventory/routes.js'
import { shoppingRouter } from './shopping/routes.js'
import { ordersRouter } from './orders/routes.js'
import { paymentsRouter } from './payments/routes.js'
import { reviewsRouter } from './reviews/routes.js'
import { analyticsRouter } from './analytics/routes.js'
import { recommendationsRouter } from './recommendations/routes.js'
import { marketRouter } from './market/routes.js'
import { alertsRouter } from './alerts/routes.js'
import { jobsRouter } from './jobs/routes.js'
import { billingRouter } from './billing/routes.js'
import { storefrontRouter } from './storefront/routes.js'
export const apiRouter = Router()
apiRouter.use(authRouter)
apiRouter.use(accountsRouter)
apiRouter.use(catalogRouter)
apiRouter.use(catalogEditorRouter)
apiRouter.use(inventoryRouter)
apiRouter.use(shoppingRouter)
apiRouter.use(ordersRouter)
apiRouter.use(paymentsRouter)
apiRouter.use(reviewsRouter)
apiRouter.use(analyticsRouter)
apiRouter.use(recommendationsRouter)
apiRouter.use(marketRouter)
apiRouter.use(alertsRouter)
apiRouter.use(jobsRouter)
apiRouter.use(billingRouter)
apiRouter.use(storefrontRouter)
