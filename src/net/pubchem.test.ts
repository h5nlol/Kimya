import { afterEach, describe, expect, it, vi } from 'vitest';
import { cidOf, detectLineType, parseProperties, pubchemByInchi, pubchemByName } from './pubchem';
import { resetFetchCachedForTests } from './fetchCached';
import { cleanRdkitError } from '../chem/importParse';

describe('detectLineType', () => {
  it.each([
    ['CC(=O)Oc1ccccc1C(=O)O', 'smiles'],
    ['CCO', 'smiles'],
    ['C1CC', 'smiles'], // SMILES-shaped but invalid: RDKit reports the error
    ['[Na+].[Cl-]', 'smiles'],
    ['c1ccccc1', 'smiles'],
    ['ibuprofen', 'name'],
    ['aspirin', 'name'],
    ['acetylsalicylic acid', 'name'],
    ['Benzene', 'name'],
    ['InChI=1S/CH4/h1H4', 'inchi'],
    ['inchi=1S/CH4/h1H4', 'inchi'],
    ['CID 3672', 'cid'],
    ['cid:3672', 'cid'],
    ['CID3672', 'cid'],
    ['   ', null],
    ['', null],
  ])('%s -> %s', (line, type) => expect(detectLineType(line)).toBe(type));

  it('reads the CID number', () => {
    expect(cidOf('CID 3672')).toBe(3672);
    expect(cidOf('ibuprofen')).toBeNull();
  });
});

const NAME_FIXTURE = { PropertyTable: { Properties: [{ CID: 3672, SMILES: 'CC(C)CC1=CC=C(C=C1)C(C)C(=O)O', Title: 'Ibuprofen, (+-)-' }] } };

describe('parseProperties', () => {
  it('reads the first hit', () => {
    expect(parseProperties(NAME_FIXTURE)).toEqual({ cid: 3672, smiles: 'CC(C)CC1=CC=C(C=C1)C(C)C(=O)O', title: 'Ibuprofen, (+-)-' });
  });
  it('accepts the IsomericSMILES key and a missing title', () => {
    expect(parseProperties({ PropertyTable: { Properties: [{ CID: 1, IsomericSMILES: 'C' }] } })).toEqual({ cid: 1, smiles: 'C' });
  });
  it('returns null for faults and empty tables', () => {
    expect(parseProperties({ Fault: { Code: 'PUGREST.NotFound' } })).toBeNull();
    expect(parseProperties({ PropertyTable: { Properties: [] } })).toBeNull();
    expect(parseProperties(null)).toBeNull();
  });
});

describe('cleanRdkitError', () => {
  it('drops the timestamp and caret lines', () => {
    expect(cleanRdkitError('[09:41:02] SMILES Parse Error: unclosed ring for input: \'C1CC\'\n')).toBe("SMILES Parse Error: unclosed ring for input: 'C1CC'");
    expect(cleanRdkitError('')).toBe('Invalid SMILES');
  });
});

describe('PubChem lookups (mocked fetch)', () => {
  afterEach(() => { vi.unstubAllGlobals(); resetFetchCachedForTests(); });
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('name hit and miss', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(reply(200, NAME_FIXTURE))
      .mockResolvedValueOnce(reply(404, { Fault: { Code: 'PUGREST.NotFound' } }));
    vi.stubGlobal('fetch', f);
    expect((await pubchemByName('ibuprofen'))?.cid).toBe(3672);
    expect(f.mock.calls[0][0]).toContain('/compound/name/ibuprofen/property/IsomericSMILES,Title/JSON');
    expect(await pubchemByName('zzzqqq')).toBeNull();
  });

  it('InChI goes out as a form-encoded POST', async () => {
    const f = vi.fn().mockResolvedValueOnce(reply(200, NAME_FIXTURE));
    vi.stubGlobal('fetch', f);
    await pubchemByInchi('InChI=1S/CH4/h1H4');
    const [url, init] = f.mock.calls[0];
    expect(url).toContain('/compound/inchi/property/');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(init.body).toBe('inchi=InChI%3D1S%2FCH4%2Fh1H4');
  });
});
