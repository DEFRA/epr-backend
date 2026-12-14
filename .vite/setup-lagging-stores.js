import { afterAll } from 'vitest'

import { forgetStoresLeftBehind } from '#common/helpers/lagging-store.js'

afterAll(() => {
  forgetStoresLeftBehind()
})
