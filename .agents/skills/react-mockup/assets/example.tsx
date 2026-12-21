import React from 'react'
import { I18nProvider, useI18n } from '@/lib/i18n'
import { SettingsCheckboxRow, SettingsSection, SETTINGS_OPTION_STACK_CLASS } from '@/components/sections/shared/SettingsSection'

const fetchAsset = window.fetch.bind(window)
window.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, location.href)
  if (url.pathname === '/api/fs/home') return Promise.resolve(Response.json({ home: '/home/demo' }))
  if (url.pathname === '/api/config/settings') return Promise.resolve(Response.json({}))
  return fetchAsset(input, init)
}

const scene = {
  Component: function Preview() {
    const { t } = useI18n()
    const [gitmoji, setGitmoji] = React.useState(false)
    const [ignored, setIgnored] = React.useState(false)
    return (
      <div className="bg-background p-5 text-foreground">
        <SettingsSection title={t('settings.openchamber.git.title')}>
          <div className={SETTINGS_OPTION_STACK_CLASS}>
            <SettingsCheckboxRow label={t('settings.openchamber.git.enableGitmoji')} checked={gitmoji} onChange={setGitmoji} />
            <SettingsCheckboxRow settingsItem="git.gitignored-files" label={t('settings.openchamber.git.showGitignored')} checked={ignored} onChange={setIgnored} />
          </div>
        </SettingsSection>
      </div>
    )
  },
  Provider: I18nProvider,
  theme: 'light',
  viewport: [520, 150],
  steps: [
    { click: '[data-settings-item="git.gitignored-files"]' },
    { expect: '[data-settings-item="git.gitignored-files"][aria-pressed="true"]' },
  ],
}

export default scene
