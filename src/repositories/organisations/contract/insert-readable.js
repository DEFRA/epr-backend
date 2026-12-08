/**
 * Inserts an organisation and waits until a read finds it, as code that reads
 * its own insert must.
 *
 * @param {*} repository - the organisations repository under test
 * @param {{ id: string }} organisation
 */
export const insertReadable = async (repository, organisation) => {
  await repository.insert(organisation)
  await repository.findById(organisation.id, 1)
}
