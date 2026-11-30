import { describe, expect, it } from 'vitest'
import { HintService, type HintContext, type HintProvider } from '../src/services/hints'

const requestContext = {
  objectiveId: 'objective-1',
  objectiveTitle: 'Find the clue',
  objectiveDetail: 'Search the room',
  evidenceTitles: [],
}

function recordingLocal(calls: number[]): HintProvider {
  return {
    name: 'local-test',
    async hint(ctx: HintContext) {
      calls.push(ctx.tier)
      return `local-${ctx.tier}`
    },
  }
}

function withOfflineNavigator<T>(run: () => Promise<T>): Promise<T> {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: false },
  })
  return run().finally(() => {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor)
    else Reflect.deleteProperty(globalThis, 'navigator')
  })
}

describe('HintService remote resilience', () => {
  it('skips the remote provider while navigator is offline', async () => {
    const localCalls: number[] = []
    let remoteCalls = 0
    const remote: HintProvider = {
      name: 'remote-test',
      async hint() {
        remoteCalls++
        return 'remote hint'
      },
    }
    const service = new HintService(recordingLocal(localCalls), remote, 0, () => 0)

    await withOfflineNavigator(async () => {
      expect(await service.request(requestContext)).toEqual({ text: 'local-1', source: 'local', tier: 1 })
    })

    expect(remoteCalls).toBe(0)
    expect(localCalls).toEqual([1])
  })

  it('serves local hints after failure without repeating the remote attempt during the window', async () => {
    let now = 0
    let remoteCalls = 0
    const localCalls: number[] = []
    const remote: HintProvider = {
      name: 'remote-test',
      async hint() {
        remoteCalls++
        throw new Error('network unavailable')
      },
    }
    const service = new HintService(recordingLocal(localCalls), remote, 0, () => now)

    expect(await service.request(requestContext)).toEqual({ text: 'local-1', source: 'local', tier: 1 })
    now += 10_000
    expect(await service.request(requestContext)).toEqual({ text: 'local-2', source: 'local', tier: 2 })

    expect(remoteCalls).toBe(1)
    expect(localCalls).toEqual([1, 2])
    expect(service.nextTier(requestContext.objectiveId)).toBe(3)
  })

  it('automatically retries the remote provider when the failure window expires', async () => {
    let now = 0
    let remoteCalls = 0
    const localCalls: number[] = []
    const remote: HintProvider = {
      name: 'remote-test',
      async hint() {
        remoteCalls++
        if (remoteCalls === 1) throw new Error('temporary outage')
        return 'remote recovered'
      },
    }
    const service = new HintService(recordingLocal(localCalls), remote, 0, () => now)

    expect(await service.request(requestContext)).toMatchObject({ source: 'local', tier: 1 })
    now = 29_999
    expect(await service.request(requestContext)).toMatchObject({ source: 'local', tier: 2 })
    expect(remoteCalls).toBe(1)
    now = 30_000
    expect(await service.request(requestContext)).toEqual({ text: 'remote recovered', source: 'remote', tier: 3 })
    expect(remoteCalls).toBe(2)
  })

  it('clears the failure window when setRemote installs a provider', async () => {
    let now = 0
    let failingCalls = 0
    let replacementCalls = 0
    const localCalls: number[] = []
    const failingRemote: HintProvider = {
      name: 'failing-remote',
      async hint() {
        failingCalls++
        throw new Error('temporary outage')
      },
    }
    const replacementRemote: HintProvider = {
      name: 'replacement-remote',
      async hint() {
        replacementCalls++
        return 'replacement hint'
      },
    }
    const service = new HintService(recordingLocal(localCalls), failingRemote, 0, () => now)

    expect(await service.request(requestContext)).toMatchObject({ source: 'local', tier: 1 })
    now = 1_000
    service.setRemote(replacementRemote)
    expect(await service.request(requestContext)).toEqual({ text: 'replacement hint', source: 'remote', tier: 2 })

    expect(failingCalls).toBe(1)
    expect(replacementCalls).toBe(1)
    expect(localCalls).toEqual([1])
  })

  it('uses a successful remote response without calling the local provider', async () => {
    const localCalls: number[] = []
    let remoteCalls = 0
    const remote: HintProvider = {
      name: 'remote-test',
      async hint(ctx) {
        remoteCalls++
        return `remote-${ctx.tier}`
      },
    }
    const service = new HintService(recordingLocal(localCalls), remote, 0, () => 0)

    expect(await service.request(requestContext)).toEqual({ text: 'remote-1', source: 'remote', tier: 1 })
    expect(remoteCalls).toBe(1)
    expect(localCalls).toEqual([])
  })
})
