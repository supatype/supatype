/**
 * Where each page is found. The first page of the menu is the home page. Its slug follows its title, so
 * looking for one called "home" would lose the front page as soon as somebody renames it.
 */
export function withPaths<Page extends { slug: string }>(pages: readonly Page[]): (Page & { path: string })[] {
  return pages.map((page, index) => ({ ...page, path: index === 0 ? "/" : `/${page.slug}/` }))
}
