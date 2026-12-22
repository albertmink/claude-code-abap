// Creating ABAP objects through the session's adt-dev connection: validate, choose the transport, create.
// Functions here take `$` and are declared with `function`, as the mod validator requires.
import type { EngineInterface } from 'claude-code';
import { isRecord } from '../core/json.ts';
import { fileUri } from '../core/uri.ts';
import { parseObjectList, typeCode } from '../core/objects.ts';
import { type TransportChoice, type WriteType, parseTransportChoice, transportNumberIn } from '../core/create.ts';
import { type Config, adt } from './source.ts';

export type NewObject = { name: string; type: WriteType; package: string; description: string };

/** Whether an object of this name and type exists (in `pkg` and its subpackages, when given). */
export async function objectExists($: EngineInterface, config: Config, name: string, type: WriteType, pkg?: string): Promise<boolean> {
  // abap_object_get_file_uri answers a missing object with its bare file name, so only the object search can tell.
  const result = await adt($, config, 'abap_repository_search_object', {
    pattern: name, maximumResults: 50, objectTypes: [type.aff.toUpperCase()], ...(pkg ? { packages: [pkg] } : {}),
  });
  const code = type.aff.toUpperCase();
  return parseObjectList(result).some(row => row.name.toUpperCase() === name && typeCode(row.type) === code);
}

const objectContent = (object: NewObject) => JSON.stringify({ packageName: object.package, name: object.name, description: object.description });

/** ADT's checks for the new object (name, namespace, package, already exists); throws with its message. */
export async function validateCreation($: EngineInterface, config: Config, object: NewObject): Promise<void> {
  await adt($, config, 'abap_object_validate_creation', { objectType: object.type.adtType, objectContent: objectContent(object) });
}

const creationIdentifier = (object: { name: string; type: WriteType; package: string }) =>
  ({ objectName: object.name, objectType: object.type.adtType, developmentPackage: object.package });

/** The transport requests ADT offers for creating the object, and whether the package records at all. */
export async function transportChoice($: EngineInterface, config: Config, object: { name: string; type: WriteType; package: string }): Promise<TransportChoice> {
  return parseTransportChoice(await adt($, config, 'abap_transport_get_request', { isCreation: true, objectIdentifier: creationIdentifier(object) }));
}

/** A new transport request for creating the object; returns its number. */
export async function createTransport($: EngineInterface, config: Config, object: { name: string; type: WriteType; package: string }, description: string): Promise<string> {
  const result = await adt($, config, 'abap_transport_create_request', { isCreation: true, objectIdentifier: creationIdentifier(object), shortDescription: description });
  const number = transportNumberIn(typeof result === 'string' ? result : JSON.stringify(result));
  if (!number) throw new Error(`ADT created no request it named: ${JSON.stringify(result).slice(0, 400)}`);
  return number;
}

/** Creates the object with its template source; returns the canonical URI of its main file. */
export async function createObject($: EngineInterface, config: Config, object: NewObject, transport: string): Promise<string> {
  const result = await adt($, config, 'abap_object_create', { objectType: object.type.adtType, objectContent: objectContent(object), transportRequestNumber: transport });
  const returned = isRecord(result) ? result.filePath ?? result.semanticFilePath : undefined;
  if (typeof returned === 'string' && returned) return fileUri(returned, config.destination);
  // No path in the answer: ask for the main file by its AFF name.
  const fallback = await adt($, config, 'abap_object_get_file_uri', { objectIdentifiers: [{ affFileName: `${object.name.replace(/^\/([^/]+)\//, '($1)').toLowerCase()}.${object.type.aff}.abap` }] });
  const uris = isRecord(fallback) && isRecord(fallback.objects) ? fallback.objects.uris : undefined;
  if (Array.isArray(uris) && typeof uris[0] === 'string') return fileUri(uris[0], config.destination);
  throw new Error('ADT created the object but named no file for it');
}
