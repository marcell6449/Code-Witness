import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDeployPlan, DeployPlanError, deployTotal, parseDemoScale } from '../lib/deploy-plan.ts';

const ACCOUNTS = {
  admin: `G${'A'.repeat(55)}`,
  agent: `G${'B'.repeat(55)}`,
  treasury: `G${'C'.repeat(55)}`,
  platform: `G${'D'.repeat(55)}`,
  supplier: `G${'E'.repeat(55)}`,
  auditor: `G${'F'.repeat(55)}`,
};
const ISSUER = `G${'G'.repeat(55)}`;

describe('parseDemoScale', () => {
  it('acepta rehearsal y final', () => {
    assert.equal(parseDemoScale('rehearsal'), 'rehearsal', 'escala de ensayo');
    assert.equal(parseDemoScale('final'), 'final', 'escala final');
  });

  it('rechaza otra escala', () => {
    assert.throws(() => parseDemoScale('prod'), DeployPlanError, 'escala desconocida');
  });
});

describe('buildDeployPlan', () => {
  it('arma 0.3/0.3/0.4 en rehearsal y 3/3/4 en final', () => {
    const rehearsal = buildDeployPlan(ACCOUNTS, ISSUER, 'eng-1', 'rehearsal');
    assert.deepEqual(rehearsal.milestones.map((m) => m.amount), ['0.3000000', '0.3000000', '0.4000000'], 'montos rehearsal');
    assert.equal(deployTotal('rehearsal'), '1.0000000', 'total rehearsal');

    const finalPlan = buildDeployPlan(ACCOUNTS, ISSUER, 'eng-2', 'final');
    assert.deepEqual(finalPlan.milestones.map((m) => m.amount), ['3.0000000', '3.0000000', '4.0000000'], 'montos final');
    assert.equal(deployTotal('final'), '10.0000000', 'total final');
  });

  it('exige 2 aprobaciones solo en el hito 3 con tesorería como approver', () => {
    const plan = buildDeployPlan(ACCOUNTS, ISSUER, 'eng-3', 'rehearsal');
    assert.deepEqual(plan.milestones.map((m) => m.approvalsTarget), [1, 1, 2], 'umbral 1, 1, 2');
    assert.deepEqual(plan.roles.approvers, [ACCOUNTS.agent, ACCOUNTS.treasury], 'approvers incluye tesorería Cavos');
  });

  it('rechaza si admin coincide con tesorería, auditor con otro rol o agent con tesorería', () => {
    assert.throws(() => buildDeployPlan({ ...ACCOUNTS, admin: ACCOUNTS.treasury }, ISSUER, 'e', 'rehearsal'), DeployPlanError, 'admin repetido');
    assert.throws(() => buildDeployPlan({ ...ACCOUNTS, auditor: ACCOUNTS.supplier }, ISSUER, 'e', 'rehearsal'), DeployPlanError, 'auditor repetido');
    assert.throws(() => buildDeployPlan({ ...ACCOUNTS, treasury: ACCOUNTS.agent }, ISSUER, 'e', 'rehearsal'), DeployPlanError, 'approvers duplicados');
  });
});
