package com.parking.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * Seeds the demo accounts at startup ({@link DemoAccountService#seed}, one transaction).
 *
 * <p>The call goes through the {@code DemoAccountService} proxy, so this catch sees the transaction's outcome
 * after its commit or rollback: a seeding failure, including a failed commit, is logged and never stops the
 * application from starting.
 */
@Component
@Profile("demo")
public class DemoDataSeeder implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(DemoDataSeeder.class);

    private final DemoAccountService demoAccounts;

    public DemoDataSeeder(DemoAccountService demoAccounts) {
        this.demoAccounts = demoAccounts;
    }

    @Override
    public void run(ApplicationArguments args) {
        try {
            log.info("Demo seeding complete: {} account(s) created", demoAccounts.seed());
        } catch (RuntimeException e) {
            // Seeding is a convenience: never block the application from serving.
            log.warn("Demo seeding failed: {}", e.getClass().getSimpleName());
        }
    }
}
