import 'package:eds_transport/main.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('local rides offer only emulator email sign-in', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: SignIn()));
    expect(find.text('Create an account'), findsOneWidget);
    expect(
      find.textContaining('Test accounts only'),
      localRide ? findsOneWidget : findsNothing,
    );
    expect(find.text('Use phone'), localRide ? findsNothing : findsOneWidget);
    expect(
      find.text('Continue with Google'),
      localRide ? findsNothing : findsOneWidget,
    );
  });

  test('trip status labels include a fallback for unknown states', () {
    expect(statusLabel('assigned'), 'Driver assigned');
    expect(statusLabel('en_route'), 'Driver en route');
    expect(statusLabel('completed'), 'Completed');
    expect(statusLabel('cancelled'), 'Cancelled');
    expect(statusLabel(null), 'Pending');
  });

  testWidgets('delivery hides ride postal fields and changes destination', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Booking(uid: 'test', onBooked: () {}),
        ),
      ),
    );
    final postal = find.byWidgetPredicate(
      (widget) => widget is Field && widget.label.startsWith('Pickup postal'),
    );
    expect(postal, findsOneWidget);
    await tester.tap(find.text('Delivery'));
    await tester.pumpAndSettle();
    expect(postal, findsNothing);
    expect(find.text('Delivery address'), findsOneWidget);
    await tester.tap(find.text('Ride'));
    await tester.pumpAndSettle();
    expect(postal, findsOneWidget);
    expect(find.text('Destination'), findsOneWidget);
  });
}
