import React from 'react';
import { ToolOrigin } from '@/hooks/useToolAccess';
import { nodeIdOfLocation } from '@/lib/locations/location';
import { OpenChamberVisualSettings } from './OpenChamberVisualSettings';
import { DeletionDialogSetting, SessionRetentionSettings } from './SessionRetentionSettings';
import { SessionCostSettings } from './SessionCostSettings';
import { FinishedWorktreesSettings } from './FinishedWorktreesSettings';
import { SessionWorkSettings } from './SessionWorkSettings';
import { PasskeySettings } from './PasskeySettings';
import { AppLinkSecuritySettings } from './AppLinkSecuritySettings';
import { DefaultsSettings, SessionContextSettings } from './DefaultsSettings';
import { GitSettings } from './GitSettings';
import { NotificationSettings } from './NotificationSettings';
import { VoiceSettings } from './VoiceSettings';
import { TunnelSettings } from './TunnelSettings';
import { OpenCodeCliSettings } from './OpenCodeCliSettings';
import { OutboundProxySettings } from './OutboundProxySettings';
import { EnvironmentVariablesSettings } from './EnvironmentVariablesSettings';
import { IsolatedSpacesSettings } from './IsolatedSpacesSettings';
import { OpenChamberToolsSettings } from './OpenChamberToolsSettings';
import { DesktopNetworkSettings } from './DesktopNetworkSettings';
import { DesktopAppSettings, DesktopQuickAccessSettings } from './DesktopAppSettings';
import { ChatSettings } from './ChatSettings';
import { GeneralConnectionAndPrivacySettings, GeneralFilesAndTerminalSettings, GeneralInterfaceSettings, TerminalSection } from './GeneralWorkspaceSettings';
import { MobileAppSettings } from './MobileAppSettings';
import { KeyboardShortcutsSettings } from './KeyboardShortcutsSettings';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsAnchorGate } from '@/components/sections/shared/SettingsSection';
import { isDesktopLocalOriginActive, isDesktopShell, isVSCodeRuntime, isWebRuntime } from '@/lib/desktop';
import { isCapacitorApp } from '@/lib/platform';
import { useI18n } from '@/lib/i18n';
import { subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import type { OpenChamberSection } from './types';
import { useHasPairedMachines } from '@/hooks/useMachines';
import { MachineEditor, MachineScope, ScopeTabs } from './MachineScope';
import { ContextFields, GeneralFields, SessionFields } from './MachineFormFields';
import { ScopedVoice } from './ScopedVoice';

const useRuntimeEndpointEpoch = (): number => {
    const [epoch, setEpoch] = React.useState(0);

    React.useEffect(() => {
        return subscribeRuntimeEndpointChanged(() => setEpoch((current) => current + 1));
    }, []);

    return epoch;
};

interface OpenChamberPageProps {
    section: OpenChamberSection;
    toolDirectory?: string | null;
}

export const OpenChamberPage: React.FC<OpenChamberPageProps> = ({ section, toolDirectory }) => {
    const { t } = useI18n();
    const runtimeEndpointEpoch = useRuntimeEndpointEpoch();

    const renderSectionContent = () => {
        switch (section) {
            case 'general':
                return <GeneralSectionContent key={runtimeEndpointEpoch} toolDirectory={toolDirectory} />;
            case 'visual':
                return <VisualSectionContent />;
            case 'chat':
                return <ChatSectionContent />;
            case 'sessions':
                return <SessionsSectionContent runtimeEndpointEpoch={runtimeEndpointEpoch} />;
            case 'shortcuts':
                return <ShortcutsSectionContent />;
            case 'git':
                return <GitSectionContent />;
            case 'notifications':
                return <NotificationSettings />;
            case 'voice':
                return <VoiceSectionContent />;
            case 'tunnel':
                return <TunnelSectionContent />;
            case 'spaces':
                return <SpacesSectionContent />;
            default:
                return null;
        }
    };

    const pageTitle = {
        general: t('settings.page.general.title'),
        visual: t('settings.page.appearance.title'),
        chat: t('settings.page.chat.title'),
        sessions: t('settings.page.sessions.title'),
        shortcuts: t('settings.page.shortcuts.title'),
        git: t('settings.page.git.title'),
        github: t('settings.page.git.title'),
        notifications: t('settings.page.notifications.title'),
        voice: t('settings.page.voice.title'),
        tunnel: t('settings.page.tunnel.title'),
        spaces: t('settings.openchamber.spaces.title'),
    }[section];

    return (
        <SettingsPageLayout
            title={pageTitle}
            namedBySidebar
            showSaveStatus
            className="openchamber-page-body"
        >
            {renderSectionContent()}
        </SettingsPageLayout>
    );
};

const ShortcutsSectionContent: React.FC = () => {
    return <KeyboardShortcutsSettings />;
};

const GeneralSectionContent: React.FC<Pick<OpenChamberPageProps, 'toolDirectory'>> = ({ toolDirectory }) => {
    const [origin] = React.useState(toolDirectory);
    const initialMachine = nodeIdOfLocation(origin) ?? undefined;
    const { t } = useI18n();
    const paired = useHasPairedMachines() && !isVSCodeRuntime();
    const isVSCode = isVSCodeRuntime();
    const runtimeEndpointEpoch = useRuntimeEndpointEpoch();
    const isLocalDesktop = isDesktopShell() && isDesktopLocalOriginActive();
    const showPasskeySettings = isWebRuntime() && !isDesktopShell() && !isVSCode && !isCapacitorApp();
    const preferences = (
        <>
            {isDesktopShell() && <DesktopAppSettings />}
            <MobileAppSettings />
            {!paired && !isVSCode && <OpenChamberToolsSettings />}
            {isLocalDesktop && <DesktopNetworkSettings />}
            {showPasskeySettings && <PasskeySettings />}
            <GeneralInterfaceSettings />
            {isLocalDesktop && <DesktopQuickAccessSettings />}
            {!paired && !isVSCode && <OpenCodeCliSettings />}
            {!paired && <SettingsAnchorGate id="general.outbound-proxy">
                <OutboundProxySettings key={runtimeEndpointEpoch} />
            </SettingsAnchorGate>}
            {!paired && !isVSCode && <EnvironmentVariablesSettings key={runtimeEndpointEpoch} />}
            <GeneralFilesAndTerminalSettings hideShell={paired} />
            <AppLinkSecuritySettings />
            <GeneralConnectionAndPrivacySettings />
        </>
    );
    if (!paired && !initialMachine) return <ToolOrigin.Provider value={origin}>{preferences}</ToolOrigin.Provider>;
    return <ToolOrigin.Provider value={origin}><ScopeTabs page="general" tabs={[
      { label: t('helpDialog.section.interface'), content: preferences },
      { label: t('settings.library.scope.machine'), content: <MachineScope bulk initialMachine={initialMachine}>{target => target.machine === 'local' ? <>
        <OpenCodeCliSettings /><TerminalSection shellOnly />
        <SettingsAnchorGate id="general.outbound-proxy"><OutboundProxySettings /></SettingsAnchorGate>
        <OpenChamberToolsSettings />
      </> : <MachineEditor area="general" target={target}>{editor => <GeneralFields editor={editor} />}</MachineEditor>}</MachineScope> },
      { label: t('settings.environment.user.title'), content: <MachineScope>{target => <EnvironmentVariablesSettings directory={target.targets[0].directory} />}</MachineScope> },
    ]} /></ToolOrigin.Provider>;
};

const VisualSectionContent: React.FC = () => {
    const isVSCode = isVSCodeRuntime();
    return <OpenChamberVisualSettings visibleSettings={[
        'theme',
        'windowControlsPosition',
        'pwaInstallName',
        'pwaOrientation',
        'mobileKeyboardMode',
        'timeFormat',
        ...(!isVSCode ? ['weekStart' as const] : []),
        'fontSize',
        'terminalFontSize',
        'editorFontSize',
        'spacing',
        'scrollbars',
        'inputBarOffset',
        'animatedActivityIndicators',
    ]} />;
};

const ChatSectionContent: React.FC = () => <ChatSettings />;

const SessionsSectionContent: React.FC<{ runtimeEndpointEpoch: number }> = ({ runtimeEndpointEpoch }) => {
    const { t } = useI18n();
    const paired = useHasPairedMachines() && !isVSCodeRuntime();
    if (paired) return <ScopeTabs page="sessions" tabs={[
      { label: t('settings.scope.preferences'), content: <><SessionWorkSettings /><DeletionDialogSetting /></> },
      { label: t('settings.library.scope.machine'), content: <MachineScope bulk>{target => target.machine === 'local' ? <>
        <DefaultsSettings /><SessionCostSettings /><SessionRetentionSettings hideDialog /><FinishedWorktreesSettings /><SessionContextSettings />
      </> : <>
        <MachineEditor area="sessions" target={target}>{editor => <SessionFields editor={editor} />}</MachineEditor>
        <MachineEditor area="context" target={target}>{editor => <ContextFields editor={editor} />}</MachineEditor>
      </>}</MachineScope> },
    ]} />;
    return (
        <>
            <DefaultsSettings key={`defaults-${runtimeEndpointEpoch}`} />
            <SessionWorkSettings />
            <SessionCostSettings />
            <SessionRetentionSettings />
            {!isVSCodeRuntime() && <FinishedWorktreesSettings />}
            <SessionContextSettings key={`context-${runtimeEndpointEpoch}`} />
        </>
    );
};

const GitSectionContent: React.FC = () => {
    return <GitSettings />;
};

const VoiceSectionContent: React.FC = () => {
    const paired = useHasPairedMachines();
    if (isVSCodeRuntime()) {
        return null;
    }
    return paired ? <ScopedVoice /> : <VoiceSettings />;
};

const SpacesSectionContent: React.FC = () => {
    if (isVSCodeRuntime()) {
        return null;
    }
    return <IsolatedSpacesSettings />;
};

const TunnelSectionContent: React.FC = () => {
    if (isVSCodeRuntime()) {
        return null;
    }
    return <TunnelSettings />;
};
