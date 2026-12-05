package com.parking.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.parking.entity.UserEntity;
import com.parking.entity.WalletEntity;
import com.parking.repository.UserRepository;
import com.parking.repository.WalletRepository;

/**
 * The account-creation transaction: a user row and its empty wallet, both or neither.
 *
 * <p>Call it through {@link AuthService#createAccount}, which protects the password (BCrypt, then the
 * {@code PasswordCipher}) before this transaction starts, so no connection is held during those calls. A separate
 * bean, not a method of {@code AuthService}: a call within one bean bypasses the {@code @Transactional} proxy.
 */
@Service
public class UserAccountService {

    private final UserRepository users;
    private final WalletRepository wallets;

    public UserAccountService(UserRepository users, WalletRepository wallets) {
        this.users = users;
        this.wallets = wallets;
    }

    /**
     * Creates the user and its wallet. Joins the caller's transaction if one is active (demo seeding).
     *
     * @param protectedPassword the stored form of the password, never the password itself
     * @return the new user's id
     */
    @Transactional
    public long create(String username, String protectedPassword) {
        UserEntity user = users.saveAndFlush(new UserEntity(username, protectedPassword));
        wallets.save(new WalletEntity(user));
        return user.getId();
    }
}
