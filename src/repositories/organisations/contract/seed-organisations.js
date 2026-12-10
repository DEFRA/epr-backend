/**
 * Seeds organisations a test needs to exist, and waits until every one of
 * them can be read, so the test body reads them as usual. Resolves the
 * organisations as stored, in the order given.
 *
 * @template T
 * @param {{
 *   insert(organisation: { id: string }): Promise<number>,
 *   findById(id: string, minimumVersion: number): Promise<T>
 * }} repository
 * @param {...{ id: string }} organisations
 * @returns {Promise<T[]>}
 */
export const seedOrganisations = async (repository, ...organisations) =>
  Promise.all(
    organisations.map(async (organisation) => {
      const version = await repository.insert(organisation)
      return repository.findById(organisation.id, version)
    })
  )
