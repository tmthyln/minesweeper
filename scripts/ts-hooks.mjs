// Lets Node run the TypeScript sources directly (type stripping): `src/` imports omit the
// `.ts` extension, as the bundler allows, so retry unresolved relative imports with it.
import {registerHooks} from 'node:module'

registerHooks({
    resolve(specifier, context, next) {
        try {
            return next(specifier, context)
        } catch (err) {
            if (err?.code === 'ERR_MODULE_NOT_FOUND' && /^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) {
                return next(`${specifier}.ts`, context)
            }
            throw err
        }
    },
})
