package com.parking.config;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.parking.repository.UserRepository;
import com.parking.service.AuthService;
import com.parking.service.VehicleService;
import com.parking.service.WalletService;

/**
 * Creates a few synthetic demo accounts ($100 balance + one vehicle each) through the normal services.
 *
 * <p>Safe when several Cloud Run instances start at the same time: everything runs in ONE transaction that
 * first takes a PostgreSQL transaction-level advisory lock, so instances seed one after another, and each
 * account is either fully created (user + wallet + vehicle + deposit) or not at all.
 *
 * <p>Called at startup by {@link DemoDataSeeder}. A separate bean, so that call goes through the
 * {@code @Transactional} proxy (a call within one bean would bypass it), and the runner's error handling stays
 * outside the transaction.
 */
@Service
@Profile("demo")
public class DemoAccountService {

    static final long ADVISORY_LOCK_KEY = 7_300_421L;
    static final BigDecimal STARTING_BALANCE = BigDecimal.valueOf(100);

    record DemoAccount(String username, String plate) {
    }

    static final List<DemoAccount> ACCOUNTS = List.of(
            new DemoAccount("demo1", "DEMO001"),
            new DemoAccount("demo2", "DEMO002"),
            new DemoAccount("demo3", "DEMO003"));

    private final AuthService authService;
    private final VehicleService vehicleService;
    private final WalletService walletService;
    private final UserRepository users;
    private final String password;

    public DemoAccountService(AuthService authService, VehicleService vehicleService, WalletService walletService,
            UserRepository users, @Value("${parking.demo.password}") String password) {
        this.authService = authService;
        this.vehicleService = vehicleService;
        this.walletService = walletService;
        this.users = users;
        this.password = password;
    }

    /** @return number of accounts created by this call. */
    @Transactional
    public int seed() {
        users.acquireTransactionLock(ADVISORY_LOCK_KEY);
        int count = 0;
        for (DemoAccount account : ACCOUNTS) {
            if (users.existsByUsername(account.username())) {
                continue;
            }
            long userId = authService.createAccount(account.username(), password);
            vehicleService.register(userId, account.plate());
            walletService.deposit(userId, STARTING_BALANCE, startingDepositKey(account));
            count++;
        }
        return count;
    }

    /** Deterministic per account: the starting deposit can never be applied twice. */
    static UUID startingDepositKey(DemoAccount account) {
        return UUID.nameUUIDFromBytes(("demo-starting-deposit:" + account.username()).getBytes(StandardCharsets.UTF_8));
    }
}
