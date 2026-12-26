import { canManageAdminAccount } from '@derasarium/shared'
import { SupportStats } from './CommandRecords'
import { lazy } from 'react'
import type { Tab, AdminUser } from './adminTypes'
import { useWorkspace } from './useWorkspace'
import { GrantTestFundsModal, TestFundingHistoryView, UserDetailDrawer } from './AdminFirstIncrementViews'
import { ActionConfirmModal, GrantCurrencyModal, MatchDetailModal } from './AdminModals'
import {
  CreateTemplateModal,
  EditTemplateModal,
  InstanceDetailModal,
  CancelCompetitionModal,
  VoidCompetitionModal,
} from './CompetitionAdminModals'
import {
  CompetitionOverviewView,
  CompetitionTemplatesView,
  CompetitionInstancesView,
  CompetitionAccountingView,
  CompetitionEligibilityView,
} from './CompetitionAdminViews'

const AdminOperationsView = lazy(() => import('./AdminOperationsView'))
const AdminLiveView = lazy(() => import('./AdminLiveView'))
const AdminSupportInboxView = lazy(() => import('./AdminSupportInboxView'))

const AdminAnalyticsView = lazy(() => import('./AdminAnalyticsView'))
const AdminPartnersView = lazy(() => import('./AdminPartnersView'))
const PlayersTable = lazy(() => import('./PlayersTable'))
const MatchesTable = lazy(() => import('./MatchesTable'))
const LedgerTable = lazy(() => import('./LedgerTable'))
const AuditTable = lazy(() => import('./AuditTable'))
import { BracketHealth, CoinsSummary } from './CommandPanels'
export default function OperationsWorkspace({
  activeTab,
  adminUser,
  navigate,
  search,
  focus,
  onUnread,
}: {
  activeTab: Tab
  adminUser: AdminUser
  navigate: (tab: string, id?: string) => void
  search: string
  focus: string
  onUnread: (value: number) => void
}) {
  const workspace = useWorkspace(activeTab, adminUser, search, focus)
  const {
    hasPerm,
    isLoading,
    setStatusMessage,
    setErrorMessage,
    compMetrics,
    compTemplates,
    createTemplateModalOpen,
    setCreateTemplateModalOpen,
    editingTemplate,
    setEditingTemplate,
    compInstances,
    compInstancePage,
    compInstanceTotal,
    compStatusFilter,
    setCompStatusFilter,
    compGameFilter,
    setCompGameFilter,
    selectedCompInstanceDetail,
    setSelectedCompInstanceDetail,
    cancelCompInstanceId,
    setCancelCompInstanceId,
    voidCompInstanceId,
    setVoidCompInstanceId,
    sandboxSummary,
    sandboxLedger,
    sandboxLedgerPage,
    sandboxLedgerTotal,
    sandboxLedgerAccountFilter,
    setSandboxLedgerAccountFilter,
    sandboxLedgerEventFilter,
    setSandboxLedgerEventFilter,
    grantSandboxFundsOpen,
    setGrantSandboxFundsOpen,
    grantTestFundsOpen,
    setGrantTestFundsOpen,
    grantTestFundsUser,
    setGrantTestFundsUser,
    fundingGrants,
    fundingQuery,
    setFundingQuery,
    gameEligibility,
    operationsData,
    liveData,
    liveLoading,
    selectedUserDetail,
    setSelectedUserDetail,
    selectedMatchDetail,
    setSelectedMatchDetail,
    viewingAuditJson,
    setViewingAuditJson,
    confirmModalConfig,
    grantModalUser,
    setGrantModalUser,
    fetchFundingGrants,
    fetchCompInstances,
    inspectCompInstance,
    fetchSandboxLedger,
    fetchOperations,
    fetchLive,
    handleCreateTemplate,
    handleEditTemplate,
    handleToggleTemplate,
    handleCancelCompetition,
    handleVoidCompetition,
    handleGrantSandboxFunds,
    startTestFunding,
    analytics,
    inspectUser,
    triggerUserAction,
    handleGrantCurrency,
  } = workspace
  return (
    <>
      {workspace.errorMessage && (
        <p className="cc-error" role="alert">
          {workspace.errorMessage}
        </p>
      )}
      {workspace.statusMessage && <p role="status">{workspace.statusMessage}</p>}
      {workspace.isLoading && (
        <div role="status" className="cc-loading">
          Updating…
        </div>
      )}
      {activeTab === 'ledger' && <CoinsSummary />}
      {activeTab === 'competitions_overview' && <BracketHealth navigate={hasPerm('WALLET_VIEW') ? navigate : undefined} />}
      {/* Competition Modals */}
      <CreateTemplateModal
        isOpen={createTemplateModalOpen}
        onClose={() => setCreateTemplateModalOpen(false)}
        onSubmit={handleCreateTemplate}
      />
      <EditTemplateModal
        isOpen={editingTemplate !== null}
        template={editingTemplate}
        onClose={() => setEditingTemplate(null)}
        onSubmit={handleEditTemplate}
      />
      <InstanceDetailModal
        isOpen={selectedCompInstanceDetail !== null}
        detail={selectedCompInstanceDetail}
        onClose={() => setSelectedCompInstanceDetail(null)}
        onCancelCompetition={(id) => setCancelCompInstanceId(id)}
        onVoidCompetition={(id) => setVoidCompInstanceId(id)}
      />
      <CancelCompetitionModal
        isOpen={cancelCompInstanceId !== null}
        instanceId={cancelCompInstanceId}
        onClose={() => setCancelCompInstanceId(null)}
        onConfirm={handleCancelCompetition}
      />
      <VoidCompetitionModal
        isOpen={voidCompInstanceId !== null}
        instanceId={voidCompInstanceId}
        onClose={() => setVoidCompInstanceId(null)}
        onConfirm={handleVoidCompetition}
      />
      <GrantTestFundsModal
        isOpen={grantSandboxFundsOpen || grantTestFundsOpen}
        initialUser={grantTestFundsUser}
        onClose={() => {
          setGrantSandboxFundsOpen(false)
          setGrantTestFundsOpen(false)
          setGrantTestFundsUser(null)
        }}
        onSubmit={handleGrantSandboxFunds}
      />

      {/* Modals */}
      {confirmModalConfig && <ActionConfirmModal config={confirmModalConfig} />}
      {grantModalUser && (
        <GrantCurrencyModal
          user={grantModalUser}
          onClose={() => setGrantModalUser(null)}
          onGrant={handleGrantCurrency}
        />
      )}
      {selectedUserDetail && (
        <UserDetailDrawer
          detail={selectedUserDetail}
          canManage={canManageAdminAccount(adminUser.role, selectedUserDetail.user.role)}
          can={hasPerm}
          navigate={navigate}
          onClose={() => setSelectedUserDetail(null)}
          onGrant={(user) => startTestFunding(user)}
          onOpenAction={(action, user) => {
            if (action === 'grant') {
              setGrantModalUser(user)
            } else {
              triggerUserAction(action as any, user)
            }
          }}
        />
      )}
      {selectedMatchDetail && (
        <MatchDetailModal
          detail={selectedMatchDetail}
          onClose={() => setSelectedMatchDetail(null)}
        />
      )}
      {viewingAuditJson && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '16px',
          }}
          onClick={() => setViewingAuditJson(null)}
        >
          <div
            style={{
              background: '#12131c',
              border: '1px solid #282a36',
              borderRadius: '8px',
              padding: '20px',
              maxWidth: '600px',
              width: '100%',
              maxHeight: '80vh',
              overflowY: 'auto',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '12px',
              }}
            >
              <h4 style={{ margin: 0, color: '#fbbf24' }}>Audit Event Details: {viewingAuditJson.action}</h4>
              <button
                type="button"
                onClick={() => setViewingAuditJson(null)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  fontSize: '16px',
                }}
              >
                ✕
              </button>
            </div>
            <pre
              style={{
                background: '#0a0a0f',
                padding: '12px',
                borderRadius: '6px',
                color: '#38bdf8',
                fontSize: '12px',
                overflowX: 'auto',
              }}
            >
              {JSON.stringify(viewingAuditJson, null, 2)}
            </pre>
          </div>
        </div>
      )}
      {/* COMPETITION TABS */}
      {activeTab === 'competitions_overview' && hasPerm('WALLET_VIEW') && (
        <CompetitionOverviewView metrics={compMetrics} onNavigateTab={(tab) => navigate(tab)} />
      )}

      {activeTab === 'competitions_templates' && (
        <CompetitionTemplatesView
          templates={compTemplates}
          onCreateClick={() => setCreateTemplateModalOpen(true)}
          onEditClick={(t) => setEditingTemplate(t)}
          onToggleClick={handleToggleTemplate}
          hasManagePerm={hasPerm('COMPETITIONS_MANAGE')}
        />
      )}

      {activeTab === 'competitions_instances' && (
        <CompetitionInstancesView
          instances={compInstances}
          total={compInstanceTotal}
          page={compInstancePage}
          statusFilter={compStatusFilter}
          gameFilter={compGameFilter}
          onStatusFilterChange={(s) => setCompStatusFilter(s)}
          onGameFilterChange={(g) => setCompGameFilter(g)}
          onSearch={(page) => fetchCompInstances(page)}
          onInspect={inspectCompInstance}
          onCancel={(id) => setCancelCompInstanceId(id)}
          onVoid={(id) => setVoidCompInstanceId(id)}
          hasCancelPerm={hasPerm('COMPETITIONS_CANCEL')}
          hasVoidPerm={hasPerm('COMPETITIONS_VOID')}
        />
      )}

      {activeTab === 'competitions_accounting' && (
        <CompetitionAccountingView
          summary={sandboxSummary}
          ledger={sandboxLedger}
          ledgerTotal={sandboxLedgerTotal}
          ledgerPage={sandboxLedgerPage}
          accountFilter={sandboxLedgerAccountFilter}
          eventFilter={sandboxLedgerEventFilter}
          onAccountFilterChange={(a) => setSandboxLedgerAccountFilter(a)}
          onEventFilterChange={(e) => setSandboxLedgerEventFilter(e)}
          onFilterLedger={(page) => fetchSandboxLedger(page)}
          onGrantClick={() => setGrantSandboxFundsOpen(true)}
          hasGrantPerm={hasPerm('WALLET_GRANT_SANDBOX')}
        />
      )}

      {activeTab === 'competitions_eligibility' && <CompetitionEligibilityView games={gameEligibility} />}

      {activeTab === 'live' && (
        <AdminLiveView
          data={liveData}
          loading={liveLoading}
          onRefresh={() => void fetchLive({ silent: false })}
        />
      )}

      {activeTab === 'support' && <SupportStats />}
      {activeTab === 'support' && hasPerm('SUPPORT_VIEW') && adminUser && (
        <AdminSupportInboxView
          navigate={navigate}
          initialThread={focus}
          currentAdminId={adminUser.id}
          canManage={hasPerm('SUPPORT_MANAGE')}
          canInspectTournament={hasPerm('WALLET_VIEW')}
          refreshNonce={0}
          onInspectUser={hasPerm('USERS_VIEW') ? (userId) => void inspectUser(userId) : undefined}
          onUnreadCountChange={onUnread}
        />
      )}

      {activeTab === 'partners' && hasPerm('PARTNERS_VIEW') && (
        <AdminPartnersView
          canManage={hasPerm('PARTNERS_MANAGE')}
          refreshNonce={0}
          onStatus={setStatusMessage}
          onError={setErrorMessage}
        />
      )}

      {activeTab === 'operations' && (
        <AdminOperationsView data={operationsData} loading={isLoading} onRefresh={fetchOperations} />
      )}

      {activeTab === 'analytics' && hasPerm('ANALYTICS_VIEW') && (
        <>
          {analytics.error && <p role="alert">{analytics.error}</p>}
          <AdminAnalyticsView
            data={analytics.data}
            range={analytics.range}
            loading={analytics.loading}
            onRangeChange={analytics.setRange}
            onRefresh={analytics.refresh}
          />
        </>
      )}

      {activeTab === 'test_funding' && (
        <TestFundingHistoryView
          grants={fundingGrants}
          query={fundingQuery}
          setQuery={setFundingQuery}
          loading={isLoading}
          onSearch={fetchFundingGrants}
          onGrant={() => startTestFunding()}
        />
      )}

      {activeTab === 'users' && <PlayersTable workspace={workspace} />}
      {activeTab === 'matches' && <MatchesTable workspace={workspace} />}
      {activeTab === 'ledger' && <LedgerTable workspace={workspace} />}
      {activeTab === 'audit' && <AuditTable workspace={workspace} />}
    </>
  )
}
