package com.parking;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;

import com.parking.config.ReservationPriceProperties;
import com.parking.config.WalletProperties;

@SpringBootApplication
@EnableConfigurationProperties({ ReservationPriceProperties.class, WalletProperties.class })
public class ParkingReservationApplication {

	public static void main(String[] args) {
		SpringApplication.run(ParkingReservationApplication.class, args);
	}

}
