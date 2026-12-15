import { register } from 'node:module';

register(
  'data:text/javascript,' +
    encodeURIComponent(`
      export async function resolve(specifier, context, nextResolve) {
        try {
          return await nextResolve(specifier, context);
        } catch (err) {
          if ((specifier.startsWith('./') || specifier.startsWith('../')) && !specifier.endsWith('.js')) {
            return nextResolve(specifier + '.js', context);
          }
          throw err;
        }
      }
    `)
);
