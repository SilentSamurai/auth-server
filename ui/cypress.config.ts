import {defineConfig} from 'cypress'
import {authIdpTasks, removeAuthIdpHome} from './cypress/auth-idp-tasks'
import {webhookServerTasks} from './cypress/webhook-server-tasks'

export default defineConfig({

    e2e: {
        baseUrl: 'http://localhost:4200',
        experimentalStudio: true,
        chromeWebSecurity: false,
        experimentalOriginDependencies: true,
        setupNodeEvents(on) {
            on('task', authIdpTasks);
            on('task', webhookServerTasks);
            on('after:run', removeAuthIdpHome);
        },
    },

    env: {
        superAdminEmail: 'admin@auth.server.com',
        superAdminPassword: 'admin9000',
        superAdminClientId: 'auth.server.com',
        shireTenantAdminEmail: 'admin@shire.local',
        shireTenantAdminPassword: 'admin9000',
        shireTenantAdminClientId: 'shire.local',
        adminTenantUserEmail: 'legolas@mail.com',
        adminTenantUserPassword: 'legolas9000',
        // Only for super-admin-user-lock-unlock.cy.ts, which locks this user: no other spec may log in with it
        lockTestEmail: 'admin@lothlorien.local',
        lockTestPassword: 'admin9000',
        lockTestClientId: 'lothlorien.local',
        appOwnedRolesTestEmail: 'admin@app-roles-test.local',
        appOwnedRolesTestPassword: 'admin9000',
        appOwnedRolesTestClientId: 'app-roles-test.local',
    },

})
