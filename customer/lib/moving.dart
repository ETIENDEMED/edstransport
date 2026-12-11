import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
// Keep the Material API available across Flutter SDK releases.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:uuid/uuid.dart';

typedef MoveData = Map<String, dynamic>;

final _store = FirebaseFirestore.instance;
final _functions = FirebaseFunctions.instanceFor(
  region: 'northamerica-northeast1',
);
const _uuid = Uuid();
String _cad(int cents) => 'CA\$${(cents / 100).toStringAsFixed(2)}';
const _steps = [
  'Moving service',
  'Addresses and stops',
  'Date and time',
  'Property type and size',
  'Access and parking',
  'Additional services',
  'Contact information',
  'Review request',
];
const _sizes = [
  'Single item',
  'Studio apartment',
  'One-bedroom property',
  'Two-bedroom property',
  'Three-bedroom property',
  'Four-bedroom property',
  'Five-bedroom or larger property',
  'Commercial property',
  'Custom move',
];
const _stateLabels = {
  'requested': 'Requested',
  'pending_quote': 'Pending quote',
  'quoted': 'Quote received',
  'confirmed': 'Confirmed',
  'in_progress': 'In progress',
  'completed': 'Completed',
  'cancelled': 'Cancelled',
};
const _serviceIcons = {
  'home': Icons.home_outlined,
  'building': Icons.apartment,
  'briefcase': Icons.work_outline,
  'pin': Icons.place_outlined,
  'route': Icons.alt_route,
  'box': Icons.inventory_2_outlined,
  'book': Icons.school_outlined,
  'people': Icons.people_outline,
  'tool': Icons.build_outlined,
  'tag': Icons.local_offer_outlined,
  'clock': Icons.schedule,
};

CollectionReference<MoveData> _drafts(String uid) =>
    _store.collection('customers').doc(uid).collection('movingDrafts');

Future<MoveData> _catalog() async {
  try {
    final saved = (await _store.doc('movingSettings/catalog').get()).data();
    if (saved != null) return saved;
  } on FirebaseException {
    // The bundled service list is available before the first catalog save.
  }
  return jsonDecode(await rootBundle.loadString('assets/moving-catalog.json'))
      as MoveData;
}

List<MoveData> _active(MoveData catalog, String section) =>
    (catalog[section] as List<dynamic>)
        .whereType<MoveData>()
        .where((record) => record['active'] == true)
        .toList();

class MyMoves extends StatefulWidget {
  const MyMoves({required this.user, super.key});
  final User user;

  @override
  State<MyMoves> createState() => _MyMovesState();
}

class _MyMovesState extends State<MyMoves> {
  late final Future<MoveData> services = _catalog();
  late final Stream<QuerySnapshot<MoveData>> requests = _store
      .collection('movingRequests')
      .where('customerId', isEqualTo: widget.user.uid)
      .orderBy('createdAt', descending: true)
      .limit(20)
      .snapshots();
  late final Stream<QuerySnapshot<MoveData>> drafts = _drafts(
    widget.user.uid,
  ).orderBy('updatedAt', descending: true).limit(20).snapshots();

  void open({
    String kind = 'booking',
    String? id,
    MoveData? saved,
    bool editing = false,
  }) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => MoveWizard(
          user: widget.user,
          kind: kind,
          id: id,
          saved: saved,
          editing: editing,
        ),
      ),
    );
  }

  Future<void> edit(QueryDocumentSnapshot<MoveData> record) async {
    try {
      final stops = await record.reference
          .collection('stops')
          .orderBy('position')
          .limit(5)
          .get();
      if (!mounted) return;
      open(
        id: record.id,
        kind: record.data()['kind'] == 'quote' ? 'quote' : 'booking',
        saved: {
          'form': {
            ...record.data(),
            'stops': stops.docs.map((d) => d.data()).toList(),
          },
        },
        editing: true,
      );
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not load this moving request.')),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) => ListView(
    padding: const EdgeInsets.all(16),
    children: [
      Text(
        'ED’S Moving & Logistics',
        style: Theme.of(context).textTheme.headlineSmall,
      ),
      const SizedBox(height: 8),
      const Text(
        'Choose a moving day or request a free quote. ED’S will confirm availability and pricing.',
      ),
      const SizedBox(height: 12),
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          FilledButton.icon(
            onPressed: open,
            icon: const Icon(Icons.local_shipping_outlined),
            label: const Text('Book a move'),
          ),
          OutlinedButton(
            onPressed: () => open(kind: 'quote'),
            child: const Text('Get a free quote'),
          ),
        ],
      ),
      const SizedBox(height: 18),
      ExpansionTile(
        title: const Text('Explore moving services'),
        children: [
          FutureBuilder(
            future: services,
            builder: (context, snapshot) {
              if (snapshot.hasError) {
                return const Text('The service list could not load.');
              }
              if (!snapshot.hasData) return const LinearProgressIndicator();
              return Column(
                children: [
                  for (final item in _active(snapshot.data!, 'services'))
                    ListTile(
                      leading: Icon(
                        _serviceIcons[item['icon']] ??
                            Icons.local_shipping_outlined,
                      ),
                      title: Text(item['name'] as String),
                      subtitle: Text(item['description'] as String),
                      onTap: () => open(
                        saved: {
                          'form': {'serviceId': item['id']},
                        },
                      ),
                    ),
                ],
              );
            },
          ),
        ],
      ),
      const SizedBox(height: 12),
      Text('My Moves', style: Theme.of(context).textTheme.titleLarge),
      StreamBuilder(
        stream: drafts,
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            return const Text('Saved drafts could not load.');
          }
          final docs = snapshot.data?.docs ?? [];
          return Column(
            children: [
              for (final draft in docs)
                ListTile(
                  leading: const Icon(Icons.edit_note),
                  title: const Text('Resume moving draft'),
                  subtitle: Text(
                    (draft.data()['form'] as Map?)?['movingDay']?.toString() ??
                        '',
                  ),
                  onTap: () => open(id: draft.id, saved: draft.data()),
                ),
            ],
          );
        },
      ),
      StreamBuilder(
        stream: requests,
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            return const Text('Moving requests could not load.');
          }
          if (!snapshot.hasData) {
            return const Center(child: CircularProgressIndicator());
          }
          final docs = snapshot.data!.docs;
          if (docs.isEmpty) return const Text('No moving requests yet.');
          return Column(
            children: [
              for (final move in docs)
                ListTile(
                  leading: const Icon(Icons.local_shipping_outlined),
                  title: Text(
                    move.data()['serviceName']?.toString() ?? 'Moving service',
                  ),
                  subtitle: Text(
                    '${move.data()['movingDay'] ?? ''} · ${_stateLabels[move.data()['status']] ?? 'Requested'}',
                  ),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => _MoveDetails(
                        ref: move.reference,
                        onEdit: () => edit(move),
                      ),
                    ),
                  ),
                ),
            ],
          );
        },
      ),
    ],
  );
}

class _MoveDetails extends StatelessWidget {
  const _MoveDetails({required this.ref, required this.onEdit});
  final DocumentReference<MoveData> ref;
  final VoidCallback onEdit;

  Future<void> cancel(BuildContext context) async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('Cancel this moving request?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog, false),
            child: const Text('Keep request'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: const Text('Cancel request'),
          ),
        ],
      ),
    );
    if (confirm != true || !context.mounted) return;
    try {
      await _functions.httpsCallable('updateMovingBooking').call({
        'id': ref.id,
        'status': 'cancelled',
      });
    } catch (_) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Could not cancel this request. Contact ED’S for help.',
            ),
          ),
        );
      }
    }
  }

  Future<void> support(BuildContext context) async {
    var message = '';
    final send = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('Ask ED’S about this move'),
        content: TextField(
          maxLength: 1000,
          maxLines: 3,
          onChanged: (text) => message = text,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog, false),
            child: const Text('Back'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: const Text('Send'),
          ),
        ],
      ),
    );
    if (send != true || message.trim().isEmpty || !context.mounted) return;
    try {
      await _functions.httpsCallable('requestMovingSupport').call({
        'id': ref.id,
        'supportId': _uuid.v4(),
        'message': message.trim(),
      });
      if (context.mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('Support request sent.')));
      }
    } catch (_) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not send your support request.')),
        );
      }
    }
  }

  Future<void> openMovingPayment(BuildContext context) async {
    const website = String.fromEnvironment(
      'ED_PAYMENT_ORIGIN',
      defaultValue: 'https://eds-transport-alberta.seasonalkrill3.chatgpt.site',
    );
    final origin = Uri.tryParse(website);
    if (origin?.scheme == 'https' && origin!.host.isNotEmpty) {
      final checkout = origin.replace(
        path: '/pay/',
        queryParameters: {'kind': 'moving', 'ref': ref.id},
      );
      try {
        if (await launchUrl(checkout, mode: LaunchMode.externalApplication)) {
          return;
        }
      } catch (_) {
        // Retain the request when the device cannot open a browser.
      }
    }
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not open moving checkout.')),
      );
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Moving request')),
    body: StreamBuilder(
      stream: ref.snapshots(),
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          return const Center(child: Text('Could not load this request.'));
        }
        if (!snapshot.hasData) {
          return const Center(child: CircularProgressIndicator());
        }
        final move = snapshot.data!.data();
        if (move == null) {
          return const Center(child: Text('This request is unavailable.'));
        }
        final editable = [
          'requested',
          'pending_quote',
          'quoted',
        ].contains(move['status']);
        return ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text(
              move['serviceName']?.toString() ?? 'Moving service',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            Text(
              '${_stateLabels[move['status']] ?? 'Requested'} · ${move['movingDay'] ?? ''}',
            ),
            Text('${move['pickup']} to ${move['destination']}'),
            Text('Reference ${ref.id}'),
            if (move['pickupDetails'] != null)
              Text(move['pickupDetails'].toString()),
            const SizedBox(height: 8),
            StreamBuilder(
              stream: ref.collection('quotes').doc('request').snapshots(),
              builder: (context, value) {
                final quote = value.data?.data();
                final amount = quote?['amountCents'];
                final total = quote?['totalCents'];
                final estimate = (move['estimate'] as Map?)?['totalCents'];
                final checkout =
                    quote?['version'] is int &&
                    amount is int &&
                    amount > 0 &&
                    [
                      'confirmed',
                      'in_progress',
                      'completed',
                    ].contains(move['status']);
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (total is int)
                      Text('Quoted total ${_cad(total)} including tax')
                    else if (amount is int)
                      Text('Quote ${_cad(amount)}')
                    else if (estimate is int)
                      Text('Estimated total ${_cad(estimate)} including GST'),
                    if (checkout)
                      TextButton(
                        onPressed: () => openMovingPayment(context),
                        child: const Text(
                          'Review agreement and payment on the web',
                        ),
                      ),
                  ],
                );
              },
            ),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (editable)
                  OutlinedButton(
                    onPressed: onEdit,
                    child: const Text('Edit request'),
                  ),
                if (editable)
                  OutlinedButton(
                    onPressed: () => cancel(context),
                    child: const Text('Cancel request'),
                  ),
                OutlinedButton(
                  onPressed: () => support(context),
                  child: const Text('Get support'),
                ),
              ],
            ),
            for (final section in {
              'stops': 'Additional stops',
              'history': 'Status history',
              'support': 'Support requests',
              'documents': 'Moving documents',
            }.entries)
              _MoveSection(
                ref: ref,
                keyName: section.key,
                title: section.value,
              ),
          ],
        );
      },
    ),
  );
}

class _MoveSection extends StatelessWidget {
  const _MoveSection({
    required this.ref,
    required this.keyName,
    required this.title,
  });
  final DocumentReference<MoveData> ref;
  final String keyName;
  final String title;
  @override
  Widget build(BuildContext context) => StreamBuilder(
    stream: ref.collection(keyName).limit(25).snapshots(),
    builder: (context, snapshot) {
      final docs = snapshot.data?.docs ?? [];
      return ExpansionTile(
        title: Text(title),
        children: [
          if (docs.isEmpty) const ListTile(title: Text('No entries yet.')),
          for (final doc in docs)
            ListTile(
              title: Text(
                (doc.data()['name'] ??
                        doc.data()['address'] ??
                        doc.data()['message'] ??
                        _stateLabels[doc.data()['status']] ??
                        'Update')
                    .toString(),
              ),
            ),
          if (keyName == 'documents' && docs.isNotEmpty)
            ListTile(
              title: const Text('Download documents from the website'),
              onTap: () => launchUrl(
                Uri.parse(
                  'https://eds-transport-alberta.seasonalkrill3.chatgpt.site/account/?view=moves',
                ),
                mode: LaunchMode.externalApplication,
              ),
            ),
        ],
      );
    },
  );
}

class MoveWizard extends StatefulWidget {
  const MoveWizard({
    required this.user,
    required this.kind,
    this.id,
    this.saved,
    this.editing = false,
    super.key,
  });
  final User user;
  final String kind;
  final String? id;
  final MoveData? saved;
  final bool editing;

  @override
  State<MoveWizard> createState() => _MoveWizardState();
}

class _MoveWizardState extends State<MoveWizard> {
  final form = GlobalKey<FormState>();
  late final String id = widget.id ?? _uuid.v4();
  late final Future<MoveData> catalog = _catalog();
  late int step = (widget.saved?['step'] as int? ?? 0).clamp(0, 7);
  late final MoveData data = {
    'kind': widget.kind,
    'preferredTime': 'Flexible',
    'addonIds': <String>[],
    'stops': <MoveData>[],
    ...?widget.saved?['form'] as MoveData?,
  };
  late final MoveData access = {
    'floors': 0,
    'staircases': 0,
    'elevator': 'Unknown',
    'parking': 'Unknown',
    'distance': 'Unknown',
    'restrictions': '',
    ...?data['access'] as MoveData?,
  };
  bool busy = false;
  String? reference;
  int? estimate;
  String status = '';
  late Future<String> availability = checkDate(data['movingDay'] as String?);

  Future<String> checkDate(String? day) async {
    if (day == null || day.isEmpty) return '';
    try {
      final result = await _functions
          .httpsCallable('checkMovingDay')
          .call<MoveData>({'day': day});
      return switch (result.data['status']) {
        'available' =>
          'There is room on this date. ED’S will confirm your booking.',
        'full' =>
          'This date is full. Choose another date or ask ED’S about options.',
        _ => 'Availability on this date is reviewed by dispatch.',
      };
    } on FirebaseException {
      return 'Availability will be checked by dispatch.';
    }
  }

  bool get currentUser =>
      FirebaseAuth.instance.currentUser?.uid == widget.user.uid;

  MoveData payload() => {
    for (final key in [
      'kind',
      'serviceId',
      'pickup',
      'destination',
      'stops',
      'movingDay',
      'preferredTime',
      'propertyType',
      'propertySize',
      'addonIds',
      'contactName',
      'contact',
      'pickupDetails',
      'instructions',
      'revision',
    ])
      if (data.containsKey(key)) key: data[key],
    'access': access,
  };

  Widget input(
    String key,
    String label, {
    MoveData? target,
    int max = 250,
    int lines = 1,
    bool optional = false,
    bool address = false,
    bool count = false,
    bool contact = false,
  }) {
    final values = target ?? data;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: TextFormField(
        initialValue: values[key]?.toString(),
        decoration: InputDecoration(labelText: label),
        maxLength: max,
        maxLines: lines,
        keyboardType: count ? TextInputType.number : TextInputType.text,
        onChanged: (value) {
          values[key] = count ? int.tryParse(value) ?? -1 : value;
        },
        validator: (raw) {
          final value = (raw ?? '').trim();
          if (optional && value.isEmpty) return null;
          if (value.isEmpty) return 'Complete this field.';
          if (address &&
              (value.length < 6 || !value.contains(RegExp(r'[A-Za-zÀ-ÿ]')))) {
            return 'Enter a street address or named location and community.';
          }
          if (count &&
              ((int.tryParse(value) ?? -1) < 0 ||
                  (int.tryParse(value) ?? 201) > 200)) {
            return 'Enter a number from 0 to 200.';
          }
          if (contact &&
              !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(value) &&
              !RegExp(
                r'^(?:\+?1)?\d{10}$',
              ).hasMatch(value.replaceAll(RegExp(r'[ ().-]'), ''))) {
            return 'Enter a phone number or email.';
          }
          return null;
        },
      ),
    );
  }

  Widget choice(
    String key,
    String label,
    List<String> values, {
    MoveData? target,
    Map<String, String>? names,
  }) {
    final record = target ?? data;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: DropdownButtonFormField<String>(
        isExpanded: true,
        initialValue: values.contains(record[key])
            ? record[key] as String
            : null,
        decoration: InputDecoration(labelText: label),
        items: values
            .map(
              (value) => DropdownMenuItem(
                value: value,
                child: Text(
                  names?[value] ?? value,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            )
            .toList(),
        onChanged: (value) {
          record[key] = value;
        },
        validator: (value) => value == null ? 'Choose an option.' : null,
      ),
    );
  }

  Future<void> chooseDate() async {
    final today = DateUtils.dateOnly(DateTime.now());
    final selected = DateTime.tryParse(data['movingDay']?.toString() ?? '');
    final first = today.subtract(const Duration(days: 1));
    final date = await showDatePicker(
      context: context,
      firstDate: first,
      lastDate: DateTime(today.year + 5),
      initialDate:
          selected != null &&
              !selected.isBefore(first) &&
              selected.isBefore(DateTime(today.year + 5))
          ? selected
          : today,
    );
    if (date != null && mounted) {
      final day = date.toIso8601String().substring(0, 10);
      setState(() {
        data['movingDay'] = day;
        availability = checkDate(day);
      });
    }
  }

  List<Widget> fields(MoveData config) {
    final services = {
      for (final row in _active(config, 'services'))
        row['id'] as String: row['name'] as String,
    };
    final stops = (data['stops'] as List).cast<MoveData>();
    final extras = (data['addonIds'] as List).cast<String>();
    switch (step) {
      case 0:
        return [
          choice(
            'serviceId',
            'Moving service',
            services.keys.toList(),
            names: services,
          ),
        ];
      case 1:
        return [
          input('pickup', 'Pickup address and community', address: true),
          input(
            'destination',
            'Destination address and community',
            address: true,
          ),
          for (var i = 0; i < stops.length; i++) ...[
            input(
              'address',
              'Stop ${i + 1} address',
              target: stops[i],
              address: true,
            ),
            input(
              'notes',
              'Stop instructions (optional)',
              target: stops[i],
              optional: true,
              max: 160,
            ),
            OutlinedButton(
              onPressed: () => setState(() => stops.removeAt(i)),
              child: Text('Remove stop ${i + 1}'),
            ),
          ],
          if (stops.length < 5)
            OutlinedButton(
              onPressed: () => setState(() => stops.add({})),
              child: const Text('Add a stop'),
            ),
        ];
      case 2:
        return [
          ListTile(
            title: Text(data['movingDay']?.toString() ?? 'Choose moving day'),
            trailing: const Icon(Icons.calendar_today),
            onTap: chooseDate,
          ),
          FutureBuilder(
            future: availability,
            builder: (context, value) =>
                Text(value.data ?? 'Checking availability…'),
          ),
          choice('preferredTime', 'Preferred time in Alberta', [
            'Flexible',
            'Morning',
            'Afternoon',
            'Evening',
          ]),
        ];
      case 3:
        return [
          choice('propertyType', 'Property type', [
            'House',
            'Apartment or condo',
            'Office or commercial space',
            'Storage unit',
            'Other',
          ]),
          choice('propertySize', 'Property size', _sizes),
        ];
      case 4:
        return [
          input(
            'floors',
            'Floors to climb',
            target: access,
            max: 3,
            count: true,
          ),
          input(
            'staircases',
            'Number of staircases',
            target: access,
            max: 3,
            count: true,
          ),
          choice('elevator', 'Elevator', [
            'Unknown',
            'Available',
            'Unavailable',
          ], target: access),
          choice('parking', 'Parking', [
            'Unknown',
            'Available',
            'Restricted',
            'Unavailable',
          ], target: access),
          choice('distance', 'Distance from parking', [
            'Unknown',
            'Under 25 m',
            '25 to 50 m',
            'Over 50 m',
          ], target: access),
          input(
            'restrictions',
            'Access restrictions (optional)',
            target: access,
            max: 400,
            lines: 2,
            optional: true,
          ),
        ];
      case 5:
        return [
          for (final item in _active(config, 'addons'))
            CheckboxListTile(
              title: Text(item['name'] as String),
              value: extras.contains(item['id']),
              onChanged: (checked) => setState(
                () => checked == true
                    ? extras.add(item['id'] as String)
                    : extras.remove(item['id']),
              ),
            ),
        ];
      case 6:
        return [
          input('contactName', 'Your name', max: 100),
          input('contact', 'Phone or email', max: 120, contact: true),
          input('pickupDetails', 'What are you moving?', max: 600, lines: 3),
          input(
            'instructions',
            'Special instructions (optional)',
            max: 600,
            lines: 3,
            optional: true,
          ),
        ];
      default:
        return [
          Text(services[data['serviceId']] ?? 'Moving service'),
          Text('${data['pickup']} to ${data['destination']}'),
          for (final stop in stops) Text('Stop ${stop['address']}'),
          Text('${data['movingDay']} · ${data['preferredTime']} Alberta time'),
          Text('${data['propertyType']} · ${data['propertySize']}'),
          Text(
            'Access · ${access['floors']} floors · ${access['staircases']} staircases · Elevator ${access['elevator']} · Parking ${access['parking']} · ${access['distance']}',
          ),
          if (access['restrictions'].toString().isNotEmpty)
            Text(access['restrictions'].toString()),
          for (final item in _active(
            config,
            'addons',
          ).where((item) => extras.contains(item['id'])))
            Text(item['name'] as String),
          Text('${data['contactName']} · ${data['contact']}'),
          Text(data['pickupDetails']?.toString() ?? ''),
          if (data['instructions']?.toString().isNotEmpty == true)
            Text(data['instructions'].toString()),
          const SizedBox(height: 12),
          const Text(
            'ED’S will review availability and confirm the moving date and price with you.',
          ),
        ];
    }
  }

  Future<void> save() async {
    if (!currentUser || busy) return;
    setState(() {
      busy = true;
      status = '';
    });
    try {
      await _drafts(widget.user.uid).doc(id).set({
        'form': payload(),
        'step': step,
        'updatedAt': FieldValue.serverTimestamp(),
      });
      if (mounted) setState(() => status = 'Draft saved to My Moves.');
    } catch (_) {
      if (mounted) {
        setState(
          () =>
              status = 'Could not save the draft. Your details are still here.',
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> advance() async {
    if (!currentUser || busy || !(form.currentState?.validate() ?? false)) {
      return;
    }
    if (step == 2 && data['movingDay'] == null) {
      setState(() => status = 'Choose a moving day.');
      return;
    }
    if (step < 7) {
      setState(() {
        step++;
        status = '';
      });
      return;
    }
    setState(() {
      busy = true;
      status = '';
    });
    try {
      final response = await _functions
          .httpsCallable('submitMovingBooking')
          .call<MoveData>({...payload(), 'id': id});
      try {
        await _drafts(widget.user.uid).doc(id).delete();
      } on FirebaseException {
        /* The submitted request remains available. */
      }
      if (mounted) {
        setState(() {
          reference = response.data['id'] as String;
          estimate = (response.data['estimate'] as Map?)?['totalCents'] as int?;
        });
      }
    } on FirebaseFunctionsException catch (error) {
      if (mounted) {
        setState(
          () => status = error.code == 'internal'
              ? 'Could not send your moving request. Try again.'
              : error.message ?? 'Could not send your moving request.',
        );
      }
    } catch (_) {
      if (mounted) {
        setState(
          () => status = 'Could not send your moving request. Try again.',
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(data['kind'] == 'quote' ? 'Get a free quote' : 'Book a move'),
    ),
    body: FutureBuilder(
      future: catalog,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          return const Center(child: Text('Moving services could not load.'));
        }
        if (!snapshot.hasData) {
          return const Center(child: CircularProgressIndicator());
        }
        return ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (reference != null) ...[
              Text(
                'Moving request received',
                style: Theme.of(context).textTheme.headlineSmall,
              ),
              Text('Reference $reference'),
              if (estimate case final total?)
                Text('Estimated total ${_cad(total)} including GST'),
              const Text(
                'ED’S will contact you with the final price and booking confirmation.',
              ),
              const SizedBox(height: 12),
              FilledButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('Back to My Moves'),
              ),
            ] else ...[
              LinearProgressIndicator(value: (step + 1) / 8),
              const SizedBox(height: 12),
              Text('Step ${step + 1} of 8'),
              Text(_steps[step], style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 12),
              Form(
                key: form,
                child: Column(
                  key: ValueKey(step),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: fields(snapshot.data!),
                ),
              ),
              const SizedBox(height: 8),
              if (status.isNotEmpty)
                Semantics(liveRegion: true, child: Text(status)),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  if (step > 0)
                    OutlinedButton(
                      onPressed: busy
                          ? null
                          : () => setState(() {
                              step--;
                              status = '';
                            }),
                      child: const Text('Back'),
                    ),
                  FilledButton(
                    onPressed: busy ? null : advance,
                    child: Text(step == 7 ? 'Submit request' : 'Continue'),
                  ),
                  if (!widget.editing)
                    OutlinedButton(
                      onPressed: busy ? null : save,
                      child: const Text('Save draft'),
                    ),
                ],
              ),
            ],
          ],
        );
      },
    ),
  );
}
