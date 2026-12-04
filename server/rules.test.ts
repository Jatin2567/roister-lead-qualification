import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanFirstName, cleanCompanyName, domainMatches, postFitReason, validEmail } from './rules.ts';
test('email and domain policy examples', () => {
  assert.equal(validEmail('jane@gmail.com'), true);
  assert.equal(validEmail('bad@@acme.com'), false);
  assert.equal(postFitReason('jane@gmail.com','acme.com'), 'personal_email');
  assert.equal(postFitReason('jane@gmail.com','gmail.com'), null);
  assert.equal(postFitReason('lee@otherco.com','acme.com'), 'domain_mismatch');
  assert.equal(domainMatches('pat@acme.io','acme.com'), true);
  assert.equal(domainMatches('pat@acme.co.uk','acme.com'), true);
  assert.equal(domainMatches('pat@notacme.io','acme.com'), false);
});
test('name normalization follows assignment examples', () => {
  assert.equal(cleanFirstName('Dr. Mary Ann'), 'Mary');
  assert.equal(cleanFirstName('Jane Smith'), 'Jane Smith');
  assert.equal(cleanFirstName('Prof. John'), 'John');
  assert.equal(cleanCompanyName('TFWW, Inc (TForce Worldwide)'), 'TForce Worldwide');
  assert.equal(cleanCompanyName('Forceget Supply Chain Logistics - Powered by AI'), 'Forceget Supply Chain Logistics');
  assert.equal(cleanCompanyName('Northwind LLC'), 'Northwind');
});
