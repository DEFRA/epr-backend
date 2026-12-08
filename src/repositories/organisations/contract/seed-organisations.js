/**
 * Seeds organisations a test needs to exist, and waits until every one of
 * them can be read, so the test body reads them as usual.
 *
 * @param {{
 *   insert(organisation: { id: string }): Promise<unknown>,
 *   findById(id: string, minimumVersion: number): Promise<unknown>
 * }} repository
 * @param {...{ id: string }} organisations
 */
export const seedOrganisations = async (repository, ...organisations) => {
  await Promise.all(
    organisations.map((organisation) => repository.insert(organisation))
  )
  await Promise.all(
    organisations.map((organisation) => repository.findById(organisation.id, 1))
  )
}
