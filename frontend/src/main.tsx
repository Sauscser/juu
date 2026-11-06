import React, { useEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { Amplify } from 'aws-amplify'
import { fetchAuthSession } from 'aws-amplify/auth'
import { Authenticator } from '@aws-amplify/ui-react'
import '@aws-amplify/ui-react/styles.css'
import './styles.css'
import { AdminApp } from './AdminApp'
import { ExecutiveApp } from './ExecutiveApp'
import { LeaderApp } from './LeaderApp'
import { BrandMark } from './BrandMark'
import { apiRequest, setWorkspaceContext } from './api'

const config = {
  apiUrl: import.meta.env.DEV
    ? import.meta.env.VITE_UPPY_API_URL ? '/api' : undefined
    : import.meta.env.VITE_UPPY_API_URL?.replace(/\/+$/, ''),
  userPoolId: import.meta.env.VITE_COGNITO_USER_POOL_ID,
  userPoolClientId: import.meta.env.VITE_COGNITO_USER_POOL_CLIENT_ID,
}

function ConfigurationRequired() {
  return (
    <main className="config-error">
      <BrandMark />
      <p className="eyebrow">Workspace setup</p>
      <h1>Connect this workspace to Juu</h1>
      <p>
        Copy <code>frontend/.env.example</code> to <code>frontend/.env.local</code> and
        enter the API URL, Cognito user-pool ID, and app-client ID from your deployed
        stack outputs. Restart the web development server when done.
      </p>
    </main>
  )
}

type Membership = {
  role: 'company-admin' | 'company-leader'
  companyId: string
  companyName: string
  orgUnitId?: string
  orgUnitName?: string
}

const membershipKey = (membership: Membership) =>
  `${membership.role}|${membership.companyId}|${membership.orgUnitId ?? ''}`

const membershipLabel = (membership: Membership) => membership.role === 'company-admin'
  ? `${membership.companyName} — Company admin`
  : `${membership.companyName} — Team leader, ${membership.orgUnitName ?? 'unit'}`

function AuthenticatedWorkspace({
  email,
  apiUrl,
  onSignOut,
}: {
  email: string
  apiUrl: string
  onSignOut: () => void | Promise<void>
}) {
  const [role, setRole] = useState<'loading' | 'executive' | 'workspace' | 'unauthorized' | 'error'>('loading')
  const [memberships, setMemberships] = useState<Membership[]>([])
  const [selectedKey, setSelectedKey] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void (async () => {
      const session = await fetchAuthSession()
      const claim = session.tokens?.idToken?.payload['cognito:groups']
      const groups = Array.isArray(claim)
        ? claim
        : typeof claim === 'string'
          ? claim.replace(/^\[|\]$/g, '').split(',').map((group) => group.trim().replace(/^"|"$/g, ''))
          : []
      if (groups.includes('UppyExecutive')) {
        if (active) setRole('executive')
        return
      }
      if (!groups.includes('CompanyAdmin') && !groups.includes('CompanyLeader')) {
        if (active) setRole('unauthorized')
        return
      }
      const result = await apiRequest<{ memberships: Membership[] }>(apiUrl, '/v1/me/memberships')
      if (!active) return
      setMemberships(result.memberships)
      if (result.memberships.length === 0) {
        setRole('unauthorized')
        return
      }
      const stored = sessionStorage.getItem('juu-workspace')
      const initial = result.memberships.find((membership) => membershipKey(membership) === stored) ??
        (result.memberships.length === 1 ? result.memberships[0] : undefined)
      if (initial) selectMembership(initial)
      setRole('workspace')
    })().catch((cause: unknown) => {
      if (!active) return
      setError(cause instanceof Error ? cause.message : String(cause))
      setRole('error')
    })
    return () => { active = false }
  }, [apiUrl])

  function selectMembership(membership: Membership | undefined) {
    setWorkspaceContext(membership
      ? { companyId: membership.companyId, orgUnitId: membership.orgUnitId }
      : {})
    const key = membership ? membershipKey(membership) : ''
    if (key) sessionStorage.setItem('juu-workspace', key)
    else sessionStorage.removeItem('juu-workspace')
    setSelectedKey(key)
  }

  if (role === 'loading') return <main className="config-error"><p>Checking your Juu access…</p></main>
  if (role === 'executive') {
    return <ExecutiveApp apiUrl={apiUrl} email={email} onSignOut={onSignOut} />
  }
  if (role === 'workspace') {
    const selected = memberships.find((membership) => membershipKey(membership) === selectedKey)
    if (!selected) {
      return (
        <main className="config-error">
          <BrandMark />
          <p className="eyebrow">Choose a workspace</p>
          <h1>Where do you want to work?</h1>
          <p>Your account belongs to more than one company or role.</p>
          <div className="workspace-choices">
            {memberships.map((membership) => (
              <button
                key={membershipKey(membership)}
                className="secondary-button"
                onClick={() => selectMembership(membership)}
              >{membershipLabel(membership)}</button>
            ))}
          </div>
          <button className="secondary-button" onClick={() => { void onSignOut() }}>Sign out</button>
        </main>
      )
    }
    return (
      <>
        {memberships.length > 1 && (
          <div className="workspace-bar">
            <span className="workspace-bar-label">{memberships.filter((m) => m.role === 'company-leader').length > 1
              ? `You lead ${memberships.filter((m) => m.role === 'company-leader').length} teams — choose which to manage:`
              : 'Workspace:'}</span>
            <div className="workspace-tabs" role="tablist" aria-label="Your teams and workspaces">
              {memberships.map((membership) => (
                <button
                  key={membershipKey(membership)}
                  type="button"
                  role="tab"
                  aria-selected={membershipKey(membership) === selectedKey}
                  className={membershipKey(membership) === selectedKey ? 'workspace-tab active' : 'workspace-tab'}
                  onClick={() => selectMembership(membership)}
                >{membership.role === 'company-admin' ? `${membership.companyName} · Company admin` : membership.orgUnitName ?? 'Team'}</button>
              ))}
            </div>
          </div>
        )}
        {selected.role === 'company-admin'
          ? <AdminApp key={selectedKey} apiUrl={apiUrl} email={email} onSignOut={onSignOut} />
          : <LeaderApp key={selectedKey} apiUrl={apiUrl} email={email} onSignOut={onSignOut} />}
      </>
    )
  }
  if (role === 'unauthorized') {
    return (
      <main className="config-error">
        <h1>You do not have administrative access yet.</h1>
      </main>
    )
  }
  return (
    <main className="config-error" role="alert">
      <BrandMark />
      <p className="eyebrow">Workspace access</p>
      <h1>Unable to check your access</h1>
      <p>{error}</p>
      <button className="secondary-button" onClick={() => { void onSignOut() }}>Sign out</button>
    </main>
  )
}

if (!config.apiUrl || !config.userPoolId || !config.userPoolClientId) {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode><ConfigurationRequired /></React.StrictMode>,
  )
} else {
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId: config.userPoolId,
        userPoolClientId: config.userPoolClientId,
      },
    },
  })

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <Authenticator>
        {({ signOut, user }) => (
          <AuthenticatedWorkspace
            apiUrl={config.apiUrl}
            email={user?.signInDetails?.loginId ?? user?.username ?? 'Company admin'}
            onSignOut={async () => { await signOut?.() }}
          />
        )}
      </Authenticator>
    </React.StrictMode>,
  )
}
