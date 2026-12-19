import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PRIVACY,
  type Goal,
  type Person,
  type PrivacySettings,
  type State,
  type Visibility,
} from '../shared.ts'
import {
  canAppearInLeaderboard,
  canInteractWithCommitment,
  canSendFriendRequest,
  canViewCommitment,
  canViewProfile,
  canViewProof,
  effectiveVisibility,
  maskedCommitmentTitle,
  projectCommitmentForViewer,
  resolveRelation,
  type AccessContext,
} from '../server/policy.ts'

const ownerId = 'user_owner'
const now = Date.UTC(2026, 11, 18, 12, 0)

function makeGoal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: 'goal_1',
    owner: ownerId,
    title: 'Бег 5 км каждое утро',
    result: 'Скрин трекера бега',
    category: 'Спорт',
    proof: 'photo',
    mode: 'social',
    due: now + 86400000,
    original: now + 86400000,
    zone: 'Asia/Almaty',
    shared: false,
    status: 'active',
    version: 1,
    created: now - 3600000,
    changed: now,
    policy: 'v1',
    invite: 'inv_secret',
    candidate: 'cand_1',
    suspicious: true,
    submissions: [
      {
        at: now - 60000,
        text: 'Отчёт с фото',
        links: [],
        files: [{ id: 'file_1', name: 'run.png', type: 'image/webp', size: 1234 }],
      },
    ],
    audit: [{ at: now, what: 'Создано', by: ownerId, reason: 'Private note' }],
    ...overrides,
  }
}

const person = (id: string): Person => ({ id, name: 'User ' + id })

type RoleCase =
  | 'self'
  | 'moderator'
  | 'partner'
  | 'party'
  | 'friend'
  | 'link'
  | 'stranger'
  | 'blocked_partner'
  | 'blocked_friend'

function makeContext(
  role: RoleCase,
  ownerPrivacy: PrivacySettings = { ...DEFAULT_PRIVACY },
): AccessContext {
  return {
    viewerId: role === 'self' ? ownerId : 'viewer_' + role,
    viewerIsAdmin: role === 'moderator',
    ownerId,
    ownerPrivacy,
    isBlocked: role === 'blocked_partner' || role === 'blocked_friend',
    isPartner: role === 'partner' || role === 'blocked_partner',
    isFriend: role === 'friend' || role === 'blocked_friend',
    sharesParty: role === 'party',
    hasValidLink: role === 'link',
  }
}

const roles: RoleCase[] = [
  'self',
  'moderator',
  'partner',
  'party',
  'friend',
  'link',
  'stranger',
  'blocked_partner',
  'blocked_friend',
]

const visibilities: Visibility[] = ['private', 'partner', 'friends', 'party', 'link']
const statuses: State[] = ['active', 'submitted', 'confirmed', 'failed']

test('Матрица видимости: кто × уровень приватности × статус обязательства', () => {
  const expectedByVis: Record<Visibility, Set<RoleCase>> = {
    private: new Set(['self', 'moderator']),
    partner: new Set(['self', 'moderator', 'partner']),
    friends: new Set(['self', 'moderator', 'partner', 'friend']),
    party: new Set(['self', 'moderator', 'partner', 'party']),
    link: new Set(['self', 'moderator', 'partner', 'party', 'friend', 'link']),
  }

  for (const vis of visibilities) {
    for (const status of statuses) {
      for (const role of roles) {
        const goal = makeGoal({ visibility: vis, shared: vis === 'party', status })
        const ctx = makeContext(role)
        const expected = expectedByVis[vis].has(role)
        assert.equal(
          canViewCommitment(goal, ctx),
          expected,
          `Mismatch for vis=${vis} status=${status} role=${role}`,
        )
      }
    }
  }
})

test('Скрытие провалов (hideFailures) скрывает status=failed для всех, кроме себя и модератора', () => {
  const privacy: PrivacySettings = { ...DEFAULT_PRIVACY, defaultVisibility: 'link', hideFailures: true }
  const failedGoal = makeGoal({ status: 'failed', shared: true })
  for (const role of roles) {
    const allowed = canViewCommitment(failedGoal, makeContext(role, privacy))
    assert.equal(allowed, role === 'self' || role === 'moderator', `failed visible for ${role}`)
  }

  const overrideShowGoal = makeGoal({ status: 'failed', hideFailure: false, visibility: 'friends' })
  assert.equal(canViewCommitment(overrideShowGoal, makeContext('friend', privacy)), true)

  const overrideHideGoal = makeGoal({ status: 'failed', hideFailure: true, visibility: 'party' })
  assert.equal(
    canViewCommitment(
      overrideHideGoal,
      makeContext('party', { ...DEFAULT_PRIVACY, hideFailures: false }),
    ),
    false,
  )
})

test('Скрытие названий (hideTitles) маскирует title и result для не-ревьюеров и сохраняет для проверяющего proof', () => {
  const privacy: PrivacySettings = { ...DEFAULT_PRIVACY, defaultVisibility: 'link', hideTitles: true }
  const openGoal = makeGoal({ visibility: 'link', status: 'active' })

  for (const role of ['partner', 'party', 'friend', 'link'] as const) {
    const projected = projectCommitmentForViewer(openGoal, makeContext(role, privacy), person)
    assert.ok(projected)
    assert.equal(projected.title, maskedCommitmentTitle('Спорт'))
    assert.equal(projected.result, '')
    assert.equal(projected.titleMasked, true)
    assert.equal(projected.invite, undefined)
    assert.equal(projected.candidate, undefined)
    assert.equal(projected.applicant, undefined)
    assert.equal(projected.suspicious, undefined)
    assert.deepEqual(projected.submissions, [])
    assert.deepEqual(projected.audit, [])
  }

  const submittedForReviewer = makeGoal({
    visibility: 'private',
    status: 'submitted',
    friend: 'viewer_friend',
  })
  const revCtx = makeContext('friend', privacy)
  assert.equal(canViewCommitment(submittedForReviewer, revCtx), true)
  assert.equal(canViewProof(submittedForReviewer, revCtx), true)
  const revProjected = projectCommitmentForViewer(submittedForReviewer, revCtx, person)!
  assert.equal(revProjected.title, 'Бег 5 км каждое утро')
  assert.equal(revProjected.submissions.length, 1)

  const friendCtx = makeContext('friend', { ...DEFAULT_PRIVACY, defaultVisibility: 'friends' })
  const friendsGoal = makeGoal({ visibility: 'friends', status: 'submitted', friend: 'other_reviewer' })
  assert.equal(canViewCommitment(friendsGoal, friendCtx), true)
  assert.equal(canViewProof(friendsGoal, friendCtx), false)
  const friendProjected = projectCommitmentForViewer(friendsGoal, friendCtx, person)!
  assert.deepEqual(friendProjected.submissions, [])
  assert.deepEqual(friendProjected.audit, [])
})

test('Блокировка имеет абсолютный приоритет и запрещает профиль, заявки, взаимодействия и лидерборды', () => {
  for (const role of ['blocked_partner', 'blocked_friend'] as const) {
    const ctx = makeContext(role, {
      ...DEFAULT_PRIVACY,
      defaultVisibility: 'link',
      allowFriendRequests: true,
    })
    assert.equal(resolveRelation(ctx), 'blocked')
    const goal = makeGoal({ visibility: 'link', friend: ctx.viewerId || undefined, status: 'submitted' })
    assert.equal(canViewCommitment(goal, ctx), false)
    assert.equal(canViewProof(goal, ctx), false)
    assert.equal(canViewProfile(ctx), false)
    assert.equal(canSendFriendRequest(ctx), false)
    assert.equal(canInteractWithCommitment(goal, ctx), false)
    assert.equal(canAppearInLeaderboard(ctx), false)
    assert.equal(projectCommitmentForViewer(goal, ctx, person), null)
  }

  assert.equal(
    canSendFriendRequest(makeContext('stranger', { ...DEFAULT_PRIVACY, allowFriendRequests: false })),
    false,
  )
  assert.equal(
    canAppearInLeaderboard(makeContext('friend', { ...DEFAULT_PRIVACY, showInLeaderboards: false })),
    false,
  )
  assert.equal(
    canAppearInLeaderboard(makeContext('self', { ...DEFAULT_PRIVACY, showInLeaderboards: false })),
    true,
  )
})

test('effectiveVisibility сохраняет обратную совместимость для shared=true/false', () => {
  assert.equal(effectiveVisibility({ shared: true }, DEFAULT_PRIVACY), 'party')
  assert.equal(effectiveVisibility({ shared: false }, DEFAULT_PRIVACY), 'private')
  assert.equal(
    effectiveVisibility({ shared: false }, { ...DEFAULT_PRIVACY, defaultVisibility: 'friends' }),
    'friends',
  )
  assert.equal(
    effectiveVisibility(
      { shared: true, visibility: 'partner' },
      { ...DEFAULT_PRIVACY, defaultVisibility: 'friends' },
    ),
    'partner',
  )
})
