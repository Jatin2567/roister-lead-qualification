import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanFirstName, cleanCompanyName, domainMatches, postFitReason, validEmail } from './rules.ts';

test('email validation handles valid, malformed, and edge-case addresses', () => {
  assert.equal(validEmail('jane@gmail.com'), true);
  assert.equal(validEmail('pat@acme.io'), true);
  assert.equal(validEmail('bad@@acme.com'), false);
  assert.equal(validEmail('a@b'), false);
  assert.equal(validEmail('not-an-email'), false);
  assert.equal(validEmail('.jane@acme.com'), false);
  assert.equal(validEmail('jane..doe@acme.com'), false);
});

test('personal email and domain matching policy examples', () => {
  assert.equal(postFitReason('jane@gmail.com', 'acme.com'), 'personal_email');
  assert.equal(postFitReason('jane@gmail.com', 'gmail.com'), null);
  assert.equal(postFitReason('lee@otherco.com', 'acme.com'), 'domain_mismatch');
  assert.equal(postFitReason('pat@acme.io', 'acme.com'), null);
  assert.equal(postFitReason('john@acme.com', 'acme.com'), null);
  assert.equal(postFitReason('user@acme.com', ''), 'domain_mismatch');
});

test('domain matching supports subdomains and TLD variations', () => {
  assert.equal(domainMatches('pat@acme.io', 'acme.com'), true);
  assert.equal(domainMatches('pat@acme.co.uk', 'acme.com'), true);
  assert.equal(domainMatches('pat@acme.ca', 'acme.com'), true);
  assert.equal(domainMatches('pat@acme.de', 'acme.com'), true);
  assert.equal(domainMatches('pat@acme.com', 'go.acme.com'), true);
  assert.equal(domainMatches('pat@mail.acme.co.uk', 'acme.com'), true);
  assert.equal(domainMatches('pat@notacme.io', 'acme.com'), false);
});

test('first name cleaning follows assignment prefix and symbol rules', () => {
  assert.equal(cleanFirstName('Dr. Mary Ann'), 'Mary');
  assert.equal(cleanFirstName('Jane Smith'), 'Jane Smith');
  assert.equal(cleanFirstName('Jane  Smith'), 'Jane Smith');
  assert.equal(cleanFirstName('Dr. Jane'), 'Jane');
  assert.equal(cleanFirstName('Prof. John'), 'John');
  assert.equal(cleanFirstName('Professor John Doe'), 'John');
  assert.equal(cleanFirstName('🚀 Jane Smith'), 'Jane');
  assert.equal(cleanFirstName('Drew'), 'Drew');
  assert.equal(cleanFirstName('Sirius'), 'Sirius');
  assert.equal(cleanFirstName('לימור'), 'לימור');
});

test('company name cleaning removes suffixes, dotted forms, and headlines', () => {
  assert.equal(cleanCompanyName('TFWW, Inc (TForce Worldwide)'), 'TForce Worldwide');
  assert.equal(
    cleanCompanyName('Forceget Supply Chain Logistics - Powered by AI'),
    'Forceget Supply Chain Logistics',
  );
  assert.equal(cleanCompanyName('Acme Inc'), 'Acme');
  assert.equal(cleanCompanyName('Northwind LLC'), 'Northwind');
  assert.equal(cleanCompanyName('Example Ltd.'), 'Example');
  assert.equal(cleanCompanyName('Example Co., Ltd.'), 'Example');
  assert.equal(cleanCompanyName('Example Pte. Ltd.'), 'Example');
  assert.equal(cleanCompanyName('IMAGETEC L.P.'), 'IMAGETEC');
  assert.equal(cleanCompanyName('Golden Star Technology Inc (GST)'), 'Golden Star Technology');
  assert.equal(
    cleanCompanyName('Pharmacy Healthcare Solutions, LLC (PHSL)'),
    'Pharmacy Healthcare Solutions',
  );
});
