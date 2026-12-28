/** The course files, named one by one: the development server does not notice files added to a pattern. */
const FILES = {
  'cloud-gardens': () => import('../courses/defs/cloud-gardens.js'),
  'red-canyon': () => import('../courses/defs/red-canyon.js'),
  'neon-city': () => import('../courses/defs/neon-city.js'),
  'frost-caverns': () => import('../courses/defs/frost-caverns.js'),
  'storm-spire': () => import('../courses/defs/storm-spire.js'),
};

/** The definition of a course, or null when there is none or it cannot be loaded. */
export async function courseDef(id) {
  if (!Object.hasOwn(FILES, id)) return null;
  try {
    return (await FILES[id]()).default;
  } catch (err) {
    console.warn(`The menus could not read the course "${id}"`, err);
    return null;
  }
}
