package com.parking.recording;

import java.io.IOException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.Map;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.ApplicationPidFileWriter;
import org.springframework.boot.context.TypeExcludeFilter;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.core.type.classreading.MetadataReader;
import org.springframework.core.type.classreading.MetadataReaderFactory;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.parking.MutableClock;
import com.parking.ParkingReservationApplication;
import com.parking.TestcontainersConfiguration;
import com.parking.service.ReservationWindow;

/**
 * Recording environment for presentation Video 01 (functional demo). Test code only: never part of the boot jar.
 * <p>
 * Runs the real application (production code, production 20:00 Asia/Ho_Chi_Minh booking window) with:
 * <ul>
 * <li>throwaway PostgreSQL and Redis from {@link TestcontainersConfiguration}: every run starts empty and the
 * containers are removed when the JVM exits, so no shared or docker compose data is touched;</li>
 * <li>the integration tests' {@link MutableClock} as the {@code Clock} bean: a simulated business time that moves
 * only through {@code PUT /recording/clock} (the operating system clock is never changed);</li>
 * <li>{@code GET|PUT /recording/clock}: outside {@code /api}, so SecurityConfig permits it; the server binds to
 * 127.0.0.1 by default.</li>
 * </ul>
 * Started by {@code ./gradlew bootRecordingRun}, driven by docs/presentation/demo/record-01-functional-demo.ps1.
 */
public final class FunctionalDemoRecordingApplication {

    private FunctionalDemoRecordingApplication() {
    }

    public static void main(String[] args) {
        SpringApplication app = new SpringApplication(ParkingReservationApplication.class,
                TestcontainersConfiguration.class, RecordingClockConfiguration.class);
        // A named profile without its own yaml: application.yaml applies as on GCP, so the booking window opens at
        // 20:00 (the default profile "local" would open it at 00:00).
        app.setAdditionalProfiles("recording");
        // Loopback only, and not 8080 (a normal bootRun may be running). System properties outrank application.yaml's
        // ${PORT:8080}; command-line arguments (--server.port=...) still win.
        Map.of("server.address", "127.0.0.1", "server.port", "18080")
                .forEach((key, value) -> System.setProperty(key, System.getProperty(key, value)));
        // Writes the JVM's pid to --spring.pid.file, so the recording script stops exactly this process.
        app.addListeners(new ApplicationPidFileWriter());
        // The app scans com.parking.**, which on this classpath also holds the integration tests' own
        // @TestConfiguration classes. Skip them, as @SpringBootTest does with its TestTypeExcludeFilter.
        app.addInitializers(context -> context.getBeanFactory()
                .registerSingleton(SkipTestComponents.class.getName(), new SkipTestComponents()));
        app.run(args);
    }

    /** Excludes @TestComponent/@TestConfiguration classes (and classes nested in them) from component scanning. */
    static final class SkipTestComponents extends TypeExcludeFilter {

        @Override
        public boolean match(MetadataReader reader, MetadataReaderFactory factory) throws IOException {
            if (reader.getAnnotationMetadata().hasAnnotation(TestComponent.class.getName())
                    || reader.getAnnotationMetadata().hasMetaAnnotation(TestComponent.class.getName())) {
                return true;
            }
            String enclosing = reader.getClassMetadata().getEnclosingClassName();
            return enclosing != null && match(factory.getMetadataReader(enclosing), factory);
        }

        @Override
        public boolean equals(Object other) {
            return other != null && other.getClass() == getClass();
        }

        @Override
        public int hashCode() {
            return getClass().hashCode();
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class RecordingClockConfiguration {

        /** Simulated business time: starts at {@code recording.business-time} (business-local), default today 19:58. */
        @Bean
        @Primary
        MutableClock recordingClock(@Value("${recording.business-time:}") String businessTime,
                @Value("${parking.reservation.timezone}") String timezone) {
            ZoneId zone = ZoneId.of(timezone);
            LocalDateTime start = businessTime.isBlank()
                    ? LocalDate.now(zone).atTime(19, 58)
                    : LocalDateTime.parse(businessTime);
            return new MutableClock(start.atZone(zone).toInstant());
        }

        @Bean
        RecordingClockController recordingClockController(MutableClock recordingClock, ReservationWindow window) {
            return new RecordingClockController(recordingClock, window);
        }
    }

    /** Reads and moves the simulated business time; every value comes from the production ReservationWindow. */
    @TestComponent
    @RestController
    @RequestMapping("/recording/clock")
    public static final class RecordingClockController {

        private final MutableClock clock;
        private final ReservationWindow window;

        RecordingClockController(MutableClock clock, ReservationWindow window) {
            this.clock = clock;
            this.window = window;
        }

        @GetMapping
        public ClockState get() {
            return state();
        }

        /** Body: {@code {"businessTime":"2026-11-30T20:00:00"}}, a local date-time in the business timezone. */
        @PutMapping
        public ClockState set(@RequestBody SetClock request) {
            clock.set(LocalDateTime.parse(request.businessTime()).atZone(window.zone()).toInstant());
            return state();
        }

        private ClockState state() {
            ZonedDateTime now = ZonedDateTime.now(clock.withZone(window.zone())).truncatedTo(ChronoUnit.SECONDS);
            return new ClockState(now.format(DateTimeFormatter.ISO_LOCAL_DATE_TIME), now.getOffset().getId(),
                    window.zone().getId(), window.openTime().toString(), window.isOpen(),
                    window.targetDate().toString());
        }

        public record SetClock(String businessTime) {
        }

        public record ClockState(String businessTime, String utcOffset, String zone, String openTime, boolean open,
                String targetDate) {
        }
    }
}
